// Where the Mixbook sign-in comes from.
//
// Mixbook's "remember me" cookie together with its `session_version` cookie opens a new session without a browser
// (2026-12-15; either one alone is refused). That pair is the credential. It is read once from the user's signed-in
// browser through the ContextMint Bridge and kept on disk, or given in MIXBOOK_SESSION.
import { McpToolError, messageOf, parseBoolEnv, parseCookieHeader, readEnvVar } from '@chrischall/mcp-utils';
import { createEnvSessionCache, reportCacheWriteFailure, type SyncStatePersistence } from '@chrischall/mcp-utils/session';
import { VERSION } from './version.js';

export interface Credential {
  remember_me: string;
  session_version: string;
}

export type CredentialSource = 'env' | 'cache' | 'browser';

const SIGN_IN_HINT =
  'Sign in at mixbook.com with "Remember me" ticked, in a browser that has the ContextMint Bridge extension, then reload that page ' +
  'while this runs. Or set MIXBOOK_SESSION to "remember_me=...; session_version=..." from that browser.';

const PAIR_HINT =
  'Open the ContextMint Bridge popup in the browser and approve mixbook-mcp. Every new try shows a new code, so approve first and then ' +
  'try once more, with a mixbook.com tab open and signed in with "Remember me".';

export class NoCredentialError extends McpToolError {
  constructor(message: string, hint = SIGN_IN_HINT) {
    super(`mixbook-mcp: ${message}`, { kind: 'no_credential', hint });
    this.name = 'NoCredentialError';
  }
}

function validate(raw: unknown): Credential | null {
  const { remember_me, session_version } = Object(raw) as Partial<Record<keyof Credential, unknown>>;
  return typeof remember_me === 'string' && remember_me && typeof session_version === 'string' && session_version
    ? { remember_me, session_version }
    : null;
}

/** The pair out of a Cookie header. Every other cookie is dropped here and goes no further. */
export const readPair = (cookies: string): Credential | null => validate(parseCookieHeader(cookies));

/** MIXBOOK_SESSION, if set. */
export function credentialFromEnv(): Credential | undefined {
  const raw = readEnvVar('MIXBOOK_SESSION');
  if (raw === undefined) return undefined;
  const pair = readPair(raw);
  if (!pair) throw new NoCredentialError('MIXBOOK_SESSION needs both cookies, as "remember_me=...; session_version=...".');
  return pair;
}

export const sessionCache = (): SyncStatePersistence<Credential> | null =>
  createEnvSessionCache<Credential>({ envPrefix: 'MIXBOOK', subdir: '.mixbook-mcp', boundTo: 'mixbook-browser', validate });

export const reportCacheFailure = reportCacheWriteFailure('mixbook-mcp', { consequence: 'read the sign-in from the browser again' });

export const bridgeDisabled = (): boolean => parseBoolEnv('MIXBOOK_DISABLE_BRIDGE');

/** Read the pair from a signed-in mixbook.com tab. Nothing else uses the browser. */
export async function captureFromBrowser(): Promise<Credential> {
  if (bridgeDisabled()) throw new NoCredentialError('no Mixbook sign-in is configured.');
  // Loaded only here: most runs never need the bridge.
  const { bootstrap } = await import('@fetchproxy/bootstrap');
  let cookies: string | undefined;
  try {
    const captured = await bootstrap({
      serverName: 'mixbook-mcp',
      version: VERSION,
      domains: ['mixbook.com'],
      declare: {
        cookies: [],
        localStorage: [],
        sessionStorage: [],
        captureHeaders: [{ host: 'www.mixbook.com', path: '/api/*', headerName: 'cookie' }],
      },
      onPairCode: (code) => console.error(`[mixbook-mcp] Approve pair code ${code} in the ContextMint Bridge extension.`),
    });
    cookies = captured.capturedHeaders.cookie;
  } catch (err) {
    const said = messageOf(err);
    throw new NoCredentialError(`could not read the Mixbook sign-in from the browser (${said}).`, /pairing not yet approved/.test(said) ? PAIR_HINT : SIGN_IN_HINT);
  }
  const pair = readPair(cookies ?? '');
  if (!pair) throw new NoCredentialError('the browser is not signed in to Mixbook with "Remember me".');
  return pair;
}
