import { randomUUID } from 'node:crypto';
import {
  CookieJar,
  McpToolError,
  RequestTimeoutError,
  assertAllowedUrl,
  assertNotEdgeBlocked,
  cancellableSleep,
  describeTransportFailure,
  fetchBounded,
  readIntEnv,
  redactValues,
  truncateErrorMessage,
} from '@chrischall/mcp-utils';
import { GRAPHQL, GRAPHQL_URL, MEDIA_HOST, REST_URL, UPLOAD_URL, endpoint, type GraphqlName, type RestName } from './api.js';
import type { Page, Project } from './book.js';
import type { Layout } from './design.js';
import { FontLibrary } from './fonts.js';
import { modernDoc } from './old-text.js';
import { flowOf } from './text.js';
import { Versions } from './versions.js';
import {
  captureFromBrowser,
  bridgeDisabled,
  credentialFromEnv,
  reportCacheFailure,
  sessionCache,
  type Credential,
  type CredentialSource,
} from './session.js';

/** The largest known reply, the theme list, is about 3 MB. */
const MAX_REPLY_BYTES = 24 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 180_000;
const IMAGE_TIMEOUT_MS = 15_000;
/** Waits before a picture is asked for again. */
const IMAGE_RETRY_MS = [200, 800];
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

export class MixbookApiError extends McpToolError {
  constructor(override readonly status: number, message: string, hint?: string) {
    super(`mixbook-mcp: ${message}`, { status, kind: 'http', ...(hint ? { hint } : {}) });
    this.name = 'MixbookApiError';
  }
}

export class SessionRejectedError extends McpToolError {
  constructor(source: CredentialSource) {
    super('mixbook-mcp: Mixbook did not accept the saved sign-in.', {
      kind: 'credential_rejected',
      hint:
        source === 'env'
          ? 'Sign in at mixbook.com with "Remember me" ticked and copy both cookies into MIXBOOK_SESSION again.'
          : 'Sign in at mixbook.com with "Remember me" ticked, then try again.',
    });
    this.name = 'SessionRejectedError';
  }
}

interface Session {
  id: number;
  login: string;
  authenticity_token: string;
  oauth_token: string;
  oauth_token_secret: string;
}

interface SignedIn {
  source: CredentialSource;
  credential: Credential;
  jar: CookieJar;
  session: Session;
}

export interface CallOptions {
  /** Fills `:id` in the path. */
  id?: number | string;
  /** Fills the other names in the path. */
  params?: Record<string, number>;
  query?: Record<string, string | number>;
  body?: unknown;
}

interface Reply {
  status: number;
  text: string;
  headers: Headers;
}

export interface UploadedPhoto {
  id: number;
  name: string;
  width: number;
  height: number;
}

export class MixbookClient {
  readonly fonts = new FontLibrary();
  /** Pages as they were before a tool rebuilt them. */
  readonly versions = new Versions();
  private signedIn: Promise<SignedIn> | undefined;
  private readonly catalog = new Map<string, { at: number; data: Promise<unknown> }>();

  /** Call one REST endpoint and return its `data`. */
  call<T = unknown>(name: RestName, options: CallOptions = {}): Promise<T> {
    return this.signedInCall(
      (who) => this.send(name, options, who),
      isRefusal,
      (reply, who) => this.parse<T>(name, reply, who),
    );
  }

  /** Run one GraphQL operation and return its `data`. */
  query<T>(name: GraphqlName, variables: Record<string, unknown> = {}): Promise<T> {
    const body = JSON.stringify({ query: GRAPHQL[name], variables });
    const write = GRAPHQL[name].startsWith('mutation');
    return this.signedInCall(
      async (who) => {
        const headers = { accept: 'application/json', 'content-type': 'application/json', cookie: who.jar.header() };
        return this.fetch(GRAPHQL_URL, { method: 'POST', headers, body }, this.timeoutMs(), write);
      },
      (reply) => /"code":"(UNAUTHORIZED|INVALID_CREDENTIALS)"/.test(reply.text),
      (reply, who) => {
        const answer = this.json<{ data?: T; errors?: Array<{ message?: string }> }>(reply, who);
        if (reply.status !== 200) throw this.failure(name, reply, who);
        if (answer?.errors?.length || !answer?.data) {
          throw new MixbookApiError(200, `${name} failed: ${this.clean(answer?.errors?.[0]?.message ?? 'no data', who)}`);
        }
        return answer.data;
      },
    );
  }

  /** A mutation's payload, once Mixbook says it worked. It reports a refusal in `errors`, not as a failed request. */
  async mutate<T>(name: 'createProject' | 'archiveProject' | 'restoreProject', variables: Record<string, unknown>, what: string, hint: string): Promise<T> {
    const payload = (await this.query<Record<string, (T & { success?: boolean; errors?: string[] }) | null>>(name, variables))[name];
    if (!payload || payload.success === false || payload.errors?.length) throw new MixbookApiError(200, `Mixbook did not ${what}`, hint);
    return payload;
  }

  /** A large list that rarely changes, kept for six hours. */
  cached<T>(name: 'products' | 'themes'): Promise<T> {
    return this.keep(name, () => this.query<T>(name));
  }

  /** Everything the US store sells, as the website lists it. */
  storeProducts<T>(): Promise<T[]> {
    return this.keep('storeProducts', async () => (await this.call<{ 'en-US': T[] }>('storeProducts'))['en-US']);
  }

  private keep<T>(name: string, load: () => Promise<T>): Promise<T> {
    const held = this.catalog.get(name);
    if (held && Date.now() - held.at < CATALOG_TTL_MS) return held.data as Promise<T>;
    const data = load();
    this.catalog.set(name, { at: Date.now(), data });
    data.catch(() => this.catalog.delete(name));
    return data;
  }

  /** Who is signed in. Never returns a token. */
  async whoAmI(): Promise<{ source: CredentialSource; login: string }> {
    const { source, session } = await this.signIn();
    return { source, login: session.login };
  }

  async project(id: string): Promise<Project> {
    const data = await this.call<{ project?: Project } | null>('projectContent', { id, query: { view_key: '' } });
    if (!data?.project) throw new MixbookApiError(404, `there is no project ${id}`, 'mixbook_list_projects has the ids.');
    await this.modernize(data.project.pages);
    return data.project;
  }

  /** Have Mixbook lay the project's photos out. This stores nothing. */
  async layOut(id: number): Promise<Page[]> {
    const data = await this.call<{ variations?: Array<{ pages?: Page[] }> }>('autofill', { id, body: {} });
    const pages = data?.variations?.[0]?.pages;
    if (!pages?.length) throw new MixbookApiError(200, 'Mixbook returned no layout for these photos', 'Check that the project has photos.');
    await this.modernize(pages);
    return pages;
  }

  /** Have Mixbook work out a book in another design, with its photos and most of its words. This stores nothing. */
  async inTheme(id: number, templateId: number): Promise<Page[]> {
    const { preview } = await this.call<{ preview: Page[] }>('changeTheme', { body: { project_id: id, template_id: templateId, scope: 'full' } });
    if (!preview?.length) throw new MixbookApiError(200, 'Mixbook could not put this book in that theme', 'Try another one from mixbook_search_themes.');
    await this.modernize(preview);
    return preview;
  }

  /** The layouts for the pages of a project. Only the last list is kept: one is about 7 MB. */
  layouts(project: Project, covers = false): Promise<Layout[]> {
    const name = `layouts ${covers ? project.id : `${project.intended_product.id} ${project.template.id}`} ${covers}`;
    for (const other of this.catalog.keys()) if (other.startsWith('layouts') && other.endsWith(String(covers)) && other !== name) this.catalog.delete(other);
    const query: Record<string, number> = covers ? { project_id: project.id } : { product_id: project.intended_product.id, project_template_id: project.template.id };
    return this.keep(name, async () => (await this.call<{ layouts: Layout[] }>(covers ? 'coverLayouts' : 'layouts', { query })).layouts);
  }

  /** Give the texts that only have the old format the document that the editor would. */
  async modernize(pages: Page[]): Promise<void> {
    for (const item of pages.flatMap((p) => p.content_items)) {
      if (item.type !== 'page_text_item' || item.text_document || typeof item.text !== 'string' || !item.text) continue;
      const doc = modernDoc(item.text);
      try {
        const flow = await flowOf(doc, (style, text) => this.fonts.metrics(style, text), item.rel_width);
        Object.assign(item, { text_document: { doc, flow }, is_old_text: true });
      } catch {
        // Its font lacks a character or could not be read. The text stays as Mixbook has it.
      }
    }
  }

  async saveProject(id: number, body: unknown): Promise<void> {
    await this.call('saveProject', { id, query: { clientSessionId: randomUUID() }, body });
  }

  async uploadPhoto(bytes: Uint8Array, fileName: string, mimeType: string): Promise<UploadedPhoto> {
    const who = await this.signIn();
    const form = new FormData();
    form.append('Filedata', new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }), fileName);
    const fields = {
      Filename: fileName,
      uid: String(who.session.id),
      oauth_token: who.session.oauth_token,
      oauth_token_secret: who.session.oauth_token_secret,
      session_uuid: randomUUID(),
    };
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    const reply = await this.fetch(UPLOAD_URL, { method: 'POST', headers: { 'x-correlation-id': randomUUID() }, body: form }, UPLOAD_TIMEOUT_MS, true);
    const { id, photo } = this.json<{ id?: number; photo?: unknown[] }>(reply, who) ?? {};
    if (reply.status !== 200 || typeof id !== 'number' || !Array.isArray(photo)) {
      throw this.failure('upload', reply, who);
    }
    return { id, name: String(photo[1]), width: Number(photo[2]), height: Number(photo[3]) };
  }

  /** A picture Mixbook holds. One failed download among many is usual, so it is tried three times. */
  async image(url: string): Promise<Uint8Array> {
    assertAllowedUrl(url, { allowHosts: [MEDIA_HOST], requireHttps: true });
    const load = () => fetchBounded(url, { redirect: 'error' }, { read: 'bytes', maxBytes: MAX_IMAGE_BYTES, timeoutMs: IMAGE_TIMEOUT_MS, service: 'Mixbook' });
    for (const wait of IMAGE_RETRY_MS) {
      const res = await load().catch((err: unknown) => {
        if (err instanceof RequestTimeoutError || describeTransportFailure(err, url, 'Mixbook')) return undefined;
        throw err;
      });
      if (res?.status === 200) return res.body;
      if (res && res.status < 500) throw new MixbookApiError(res.status, `could not load a picture (HTTP ${res.status})`);
      await cancellableSleep(wait);
    }
    const res = await load();
    if (res.status !== 200) throw new MixbookApiError(res.status, `could not load a picture (HTTP ${res.status})`);
    return res.body;
  }

  private async signedInCall<T>(send: (who: SignedIn) => Promise<Reply>, refused: (reply: Reply) => boolean, read: (reply: Reply, who: SignedIn) => T): Promise<T> {
    let who = await this.signIn();
    let reply = await send(who);
    if (refused(reply)) {
      // A session lasts less long than the credential. The refused call did nothing, so it is safe to send again.
      this.signedIn = undefined;
      who = await this.signIn();
      reply = await send(who);
    }
    return read(reply, who);
  }

  // ── signing in ────────────────────────────────────────────────────────────

  private signIn(): Promise<SignedIn> {
    if (!this.signedIn) {
      const pending = this.resolve();
      this.signedIn = pending;
      pending.catch(() => (this.signedIn = undefined)); // so that the next call tries again
    }
    return this.signedIn;
  }

  private async resolve(): Promise<SignedIn> {
    const fromEnv = credentialFromEnv();
    if (fromEnv) return this.open(fromEnv, 'env');
    const cache = sessionCache();
    const stored = cache?.load();
    if (stored) {
      try {
        return await this.open(stored, 'cache');
      } catch (err) {
        // Only an outright refusal means the saved pair is dead, and only the browser can replace it.
        if (!(err instanceof SessionRejectedError) || bridgeDisabled()) throw err;
        cache!.clear();
      }
    }
    const who = await this.open(await captureFromBrowser(), 'browser');
    try {
      cache?.save(who.credential);
    } catch (err) {
      reportCacheFailure(err);
    }
    return who;
  }

  private async open(credential: Credential, source: CredentialSource): Promise<SignedIn> {
    const jar = new CookieJar();
    for (const [name, value] of Object.entries(credential)) jar.absorb([`${name}=${value}`]);
    const reply = await this.send('session', {}, { jar });
    if (isRefusal(reply)) throw new SessionRejectedError(source);
    const secrets = Object.values(credential);
    const session = this.parse<{ session?: Session }>('session', reply, undefined, secrets)?.session;
    if (!session?.oauth_token) throw new MixbookApiError(reply.status, 'Mixbook sent a session without its usual fields');
    return { source, credential, jar, session };
  }

  // ── requests ──────────────────────────────────────────────────────────────

  private async send(name: RestName, { id, params, query, body }: CallOptions, who: Pick<SignedIn, 'jar'> & Partial<SignedIn>): Promise<Reply> {
    const { method, path, write, timeoutMs } = endpoint(name);
    const url = new URL(REST_URL + path.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(String({ id, ...params }[key]))));
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, String(value));
    const headers: Record<string, string> = { accept: 'application/json', cookie: who.jar.header() };
    if (who.session) headers['x-csrf-token'] = who.session.authenticity_token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const reply = await this.fetch(
      url.href,
      { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
      timeoutMs ?? this.timeoutMs(),
      write === true,
    );
    who.jar.absorb(reply.headers);
    return reply;
  }

  private timeoutMs(): number {
    return readIntEnv('MIXBOOK_REQUEST_TIMEOUT_MS', { default: 30_000, min: 1, max: 600_000 })!;
  }

  private async fetch(url: string, init: RequestInit, timeoutMs: number, write: boolean): Promise<Reply> {
    try {
      // A redirect would carry the cookies along; the API has none.
      const res = await fetchBounded(url, { ...init, redirect: 'manual' }, { timeoutMs, maxBytes: MAX_REPLY_BYTES, service: 'Mixbook' });
      assertNotEdgeBlocked({ status: res.status, headers: res.headers, body: res.body }, { service: 'Mixbook' });
      return { status: res.status, text: res.body, headers: res.headers };
    } catch (err) {
      if (err instanceof RequestTimeoutError && write) {
        throw new McpToolError('mixbook-mcp: Mixbook did not answer in time, so it is not known whether the change was made.', {
          kind: 'timeout',
          hint: 'Read the project, photos or cart to see before trying again.',
        });
      }
      throw describeTransportFailure(err, url, 'Mixbook') ?? err;
    }
  }

  private json<T>(reply: Reply, who?: SignedIn): T | undefined {
    try {
      return JSON.parse(reply.text) as T;
    } catch {
      if (reply.status >= 200 && reply.status < 300) throw this.failure('reply', { ...reply, text: 'not JSON' }, who);
      return undefined;
    }
  }

  private parse<T>(name: RestName, reply: Reply, who?: SignedIn, secrets: string[] = []): T {
    const body = this.json<{ data?: unknown }>(reply, who);
    if (reply.status !== 200 && reply.status !== 201) throw this.failure(name, reply, who, secrets);
    const data = body?.data;
    if (data && typeof data === 'object' && (data as { success?: unknown }).success === false) {
      const said = Object.entries(Object((data as { errors?: unknown }).errors) as object).map(([field, message]) => `${field}: ${message}`);
      throw new MixbookApiError(reply.status, `Mixbook refused this request (${name})${said.length ? `: ${this.clean(said.join('; '), who)}` : ''}`);
    }
    return data as T;
  }

  private failure(name: string, reply: Reply, who?: SignedIn, secrets: string[] = []): MixbookApiError {
    let said = '';
    try {
      const { error } = JSON.parse(reply.text) as { error?: unknown };
      said = typeof error === 'string' ? error : String((error as { message?: unknown } | undefined)?.message ?? '');
    } catch {
      said = reply.text === 'not JSON' ? 'the reply was not JSON' : '';
    }
    said = this.clean(said, who, secrets);
    const hint = HINTS[reply.status];
    return new MixbookApiError(reply.status, `${name} failed (HTTP ${reply.status})${said ? `: ${said}` : ''}`, hint);
  }

  /** Text from Mixbook, without any credential it may repeat. */
  private clean(text: string, who?: SignedIn, secrets: string[] = []): string {
    const { authenticity_token, oauth_token, oauth_token_secret } = who?.session ?? {};
    const known = [...secrets, ...Object.values(who?.credential ?? {}), authenticity_token, oauth_token, oauth_token_secret];
    return truncateErrorMessage(redactValues(text, known.filter((v): v is string => Boolean(v))));
  }
}

const HINTS: Record<number, string> = {
  404: 'Check the id. mixbook_list_projects has the projects.',
  403: 'Check the id. Mixbook also answers this for a project or photo that is not on this account.',
  409: 'The project was changed somewhere else, perhaps in an open Mixbook tab. Read it again and repeat the change.',
};

const isRefusal = (reply: Reply): boolean => reply.status === 401 || (reply.status === 403 && /not authorized/i.test(reply.text));

export const client = new MixbookClient();
