// A stand-in for Mixbook at the network level. Shapes and rules were captured live on 2026-12-15; every value is invented.
import { vi } from 'vitest';
import { createTestHarness, type TestHarness, type TestHarnessOptions } from '@chrischall/mcp-utils/test';
import type { Item, Page, Project } from '../src/book.js';
import { MixbookClient } from '../src/client.js';
import type { Layout } from '../src/design.js';
import { registerAddressTools } from '../src/tools/addresses.js';
import { registerCalendarTools } from '../src/tools/calendar.js';
import { registerCartTools } from '../src/tools/cart.js';
import { registerCatalogTools } from '../src/tools/catalog.js';
import { registerDesignTools } from '../src/tools/design.js';
import { registerHealthcheckTools } from '../src/tools/healthcheck.js';
import { registerOrderTools } from '../src/tools/orders.js';
import { registerPageTools } from '../src/tools/pages.js';
import { registerPhotoTools } from '../src/tools/photos.js';
import { registerProjectTools } from '../src/tools/projects.js';
import { writeDoc, type TextStyle } from '../src/text.js';

export const PAIR = 'remember_me=fake-remember; session_version=fake-version';
export const SECRETS = ['fake-remember', 'fake-version', 'fake-csrf', 'fake-oauth', 'fake-secret'];
export const STYLE: TextStyle = { family: 'Futura', weight: 400, italic: false, size: 18, color: '#000000', lineHeight: 1.2, align: 'left' };

export const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status });
const ok = (data: unknown): Response => json({ data });

export const textItem = (id: number, text: string, over: Partial<Item> = {}): Item => ({
  id, client_id: `t${id}`, type: 'page_text_item', rel_x: 0, rel_y: 0, rel_width: 0.5, rel_height: 0.1,
  text_document: { doc: writeDoc(text, STYLE), flow: [] }, ...over,
});
export const photoItem = (id: number, photo: number | null, over: Partial<Item> = {}): Item => ({
  id, client_id: `p${id}`, type: 'page_photo_item', rel_x: 0, rel_y: 0, rel_width: 0.6, rel_height: 0.4, photo: photo === null ? null : { id: photo }, ...over,
});

/** The days of March 2027, which begins on a Monday. A cell is 0.1 wide and 0.1 high. */
export const monthItem = (id: number, over: Partial<Item> = {}): Item => {
  const font = { color: 0, size: 10, bold: false, italicize: false, underline: false, alignment: 'l', font: 'Century Gothic' };
  return { id, client_id: `m${id}`, type: 'page_month_item', rel_x: 0, rel_y: 0, rel_width: 0.7, rel_height: 0.64, month: 3, year: 2027, number_font_style: font, weekday_font_style: { ...font, bold: true }, ...over };
};

export const page = (position: number, items: Item[]): Page => ({
  id: 500 + position, position, background: { id: 900 + position, client_id: `b${position}`, rel_x: 0, rel_y: 0, rel_width: 1, rel_height: 1, background: { id: 70, urls: [{ width: 9, height: 9, url: 'https://media.mixbook.com/bg.png' }] } }, content_items: items,
});

const IMG = (name: string) => [{ width: 200, height: 200, url: `https://media.mixbook.com/${name}.png` }];
export const STICKERS = [{ id: 81, width: 200, height: 100, urls: IMG('s81') }, { id: 82, width: 100, height: 100, is_foil: true, urls: IMG('s82') }, { id: 83, width: 50, height: 100, urls: IMG('s83') }];
export const BACKGROUNDS = [{ id: 71, width: 300, height: 300, urls: IMG('b71') }, { id: 72, width: 600, height: 300, urls: IMG('b72') }];
/** Layouts as Mixbook sends them: photo slots can hold a sample photo, and texts the words of the theme. */
export const layout = (client_id: string, pages: Array<[number, Item[]]>, over: Partial<Layout> = {}): Layout => ({
  client_id, aspect_ratio: 1, is_thematic: false, pages: pages.map(([position, items]) => ({ ...page(position, items), id: null, background: null })), ...over,
});

export function makeProject(over: Partial<Project> = {}): Project {
  return {
    id: 11, name: 'Summer', modified_at: '2026-12-15T10:00:00-08:00', creator: { id: 1 },
    template: { id: 300, name: 'Sunny' }, intended_product: { id: 67, descriptive_name: 'Matte Hardcover', width: 8.5, height: 8.5, effective_aspect_ratio: 1 },
    photos: [{ id: 21, width: 2400, height: 1600 }], stickers: [{ id: 80 }], backgrounds: [{ id: 70 }], hidden_sticker_ids: [], hidden_background_ids: [],
    pages: [
      page(-3, [textItem(101, '')]),
      page(2, [{ id: 105, client_id: 's', type: 'page_sticker_item', rel_x: 0, rel_y: 0, rel_width: 1, rel_height: 1 }]),
      page(1, [photoItem(104, null)]),
      page(-1, [textItem(102, 'Year in\nReview'), photoItem(103, null)]),
      page(-2, []),
      ...Array.from({ length: 18 }, (_, i) => page(i + 3, [])),
    ],
    ...over,
  };
}

const book = (id: string, width: number, height: number, group: string, over: object = {}) => ({
  id, isAvailable: true, isOutOfStock: false, bookType: 'HARDCOVER', basePriceCents: 4299, basePricePageCount: 20, extraPagePriceCents: 179,
  minPageCount: 9, maxPageCount: 400, productGroupId: group, cover: { name: 'Matte Hardcover' }, size: { width, height }, paperType: { marketingName: 'Semi-Gloss' }, ...over,
});
const item = (id: string, cents: number, width: number, height: number, descriptiveName: string) => ({
  id, isAvailable: true, isOutOfStock: false, basePriceCents: cents, productGroupId: id, size: { width, height }, descriptiveName,
});
const card = (id: string, over: object = {}) => ({
  id, isAvailable: true, isOutOfStock: false, basePriceCents: 125, productGroupId: '100', size: { width: 7, height: 5 }, isMagnet: false, foldOrientation: null,
  trimType: { name: 'Square' }, foilType: { name: 'No Foil' }, paperType: { marketingName: 'Signature Matte' },
  pricing: { tiers: [{ quantity: 10, unitPriceCents: 244 }, { quantity: 5, unitPriceCents: 251 }] }, ...over,
});
const template = (id: string, rank: number, group: string, tags: string[]) => ({
  id, pageCount: 20, photoCount: 8, frontCoverUrl: `https://media.mixbook.com/${id}.jpg`, bestSellersRank: rank, tagGroupIds: tags, productGroupId: group,
});

export interface Call { method: string; path: string; query: Record<string, string>; body: any; cookie: string; headers: Record<string, string> }
type Override = (call: Call) => Response | Promise<Response> | undefined;

const isoDay = (date: string): string => new Date(date).toISOString().slice(0, 10);

export class FakeMixbook {
  calls: Call[] = [];
  projects = new Map<number, Project>([[11, makeProject()]]);
  archived = new Set<number>();
  photos = [21, 22];
  cart: { project: number; product: number; quantity: number; id: number; envelope?: any } | null = null;
  events = [{ id: 900, name: 'Our Anniversary', date: '2015-06-12', repeat_annually: true }];
  // Seen live: Mixbook sends the date of 2011 for a holiday whose coming date it does not know.
  holidays = [{ id: 12, name: 'Spring Day', date: '2027-03-17' }, { id: 1, name: "New Year's Day", date: '2028-01-01' }, { id: 2, name: 'Martin Luther King, Jr. Day', date: '2011-01-17' }];
  addresses = [{ id: 31, full_name: 'Ann Sender', street_line_1: '1 Example Street', city: 'Springfield', region: 'Illinois', region_abbr: 'IL', postal_code: '62701', country: 'United States' }];
  recipients = [{ ...this.addresses[0]!, id: 41, full_name: 'Bo Friend' }, { ...this.addresses[0]!, id: 42, full_name: 'Cy Friend', street_line_2: 'Apt 2' }];
  coupon: string | null = 'WELCOME';
  shipping = 1;
  zip: string | null = '62701';
  orders: object[] = [];
  layouts: Layout[] = [];
  coverLayouts: Layout[] = [];
  /** The pages of a book in another theme. */
  themed: Page[] = [];
  /** What a new project of some product looks like, when it is not the usual book. */
  made: Record<number, Partial<Project>> = {};
  /** Answers instead of the fake when it returns something. */
  override: Override | undefined;
  /** Change one kind of answer until the test ends. */
  on(match: string, answer: Override): void {
    const before = this.override;
    this.override = (c) => ((c.body?.query ?? c.path) as string).includes(match) ? (answer(c) ?? before?.(c)) : before?.(c);
  }
  to = (match: string): Call[] => this.calls.filter((c) => ((c.body?.query ?? c.path) as string).includes(match));

  install(): this {
    vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
      const url = new URL(address);
      const body = init.body instanceof FormData ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body as string) : undefined;
      const headers = (init.headers ?? {}) as Record<string, string>;
      const call: Call = { method: init.method ?? 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), body, cookie: headers.cookie ?? '', headers };
      this.calls.push(call);
      const special = await this.override?.(call);
      if (special) return special;
      if (url.hostname === 'media.mixbook.com') return new Response(new Uint8Array(url.pathname.endsWith('.png') ? [0x89, 0x50] : [0xff, 0xd8]));
      if (url.hostname === 'upload.mixbook.com') {
        const id = 1000 + this.photos.length;
        this.photos.push(id);
        return json({ id, photo: [id, body.Filename, 2400, 1600] });
      }
      return url.pathname === '/graphql' ? this.graphql(call) : this.rest(call);
    });
    return this;
  }

  private listed = (p: Project) => ({
    id: p.id, name: p.name, coverUrl: `https://media.mixbook.com/cover-${p.id}.png`, baseType: 'BOOK', createdAt: 'c', modifiedAt: 'm',
    isArchived: this.archived.has(p.id), isOrdered: p.id === 12, projectPhotosCount: p.photos.length,
  });

  private graphql({ body: { query, variables: v } }: Call): Response {
    const op = /(?:query|mutation) (\w+)/.exec(query)![1]!;
    const archive = (on: boolean) => {
      const known = this.projects.has(v.projectId);
      if (known) this.archived[on ? 'add' : 'delete'](v.projectId);
      return { success: known, errors: known ? [] : ['Request Failed'] };
    };
    switch (op) {
      case 'ProductsQuery':
        return ok({ products: { books: [book('67', 8.5, 8.5, '2'), book('69', 11, 8.5, '4', { basePriceCents: 3499 }), book('71', 8.5, 11, '3'), book('99', 5, 5, '2', { isAvailable: false })],
          calendars: [item('700', 3499, 11, 8.5, 'Wall')],
          cards: [card('300'), card('301', { foldOrientation: 'v', isMagnet: true, foilType: { name: 'Gold' }, trimType: null, paperType: null, pricing: { tiers: [] } })],
          canvasPrints: [item('3001', 4999, 10, 8, 'Personal')],
          metalPrints: [], acrylicPrints: [], posterPrints: [item('3063', 799, 14, 11, 'Glossy Poster Print')], labels: [],
        } });
      case 'Themes':
        return ok({
          themes: [
            { name: 'Sunny', templates: [template('300', 5, '2', ['1800', '1007']), template('301', 9, '4', ['1800'])] },
            { name: 'Blank', templates: [template('302', 1, '2', ['1800'])] },
            { name: 'A card', templates: [template('900', 2, '100', ['77'])] },
            { name: 'Plain', templates: [{ ...template('950', 3, '3001', ['1250']), pageCount: 0, photoCount: 0 }, template('951', 4, '700', ['500'])] },
          ],
          tagGroups: { books: [{ id: '1800', name: 'All Photo Books' }, { id: '1007', name: 'Travel Photo Books ' }], calendars: [{ id: '500', name: 'Custom Calendars' }], cards: [{ id: '77', name: 'Holiday Cards' }] },
        });
      case 'ProjectsListQuery':
        return ok({ myProjects: [...this.projects.values()].map(this.listed).filter((p) => v.filter !== 'ARCHIVED' || p.isArchived) });
      case 'ProjectQuery':
        return ok({ project: this.projects.has(Number(v.id)) ? this.listed(this.projects.get(Number(v.id))!) : null });
      case 'MyPhotosQuery':
        return ok({ myPhotos: this.photos.slice(v.offset, v.offset + v.limit).map((id) => ({ id, name: `${id}.jpg`, createdAt: 'c', takenAt: null, urls: { small: `https://media.mixbook.com/${id}.jpg` } })) });
      case 'OrdersQuery':
        return ok({ me: { orders: this.orders } });
      case 'CreateProject': {
        const id = 12;
        this.projects.set(id, makeProject({ ...this.made[v.productId], id, name: v.title, photos: v.photoIds.map((p: string) => ({ id: Number(p), width: 2400, height: 1600 })) }));
        return ok({ createProject: { project: this.listed(this.projects.get(id)!), errors: [] } });
      }
      case 'ArchiveProject':
        return ok({ archiveProject: archive(true) });
      case 'RestoreProject':
        return ok({ restoreProject: archive(false) });
    }
    throw new Error(`unexpected GraphQL ${op}`);
  }

  private rest({ method, path, body, query }: Call): Response {
    const project = this.projects.get(Number(/projects\/(\d+)/.exec(path)?.[1] ?? query.pid));
    if (path.endsWith('/sessions/current')) {
      return ok({ session: { id: 1, login: 'me@example.com', authenticity_token: 'fake-csrf', oauth_token: 'fake-oauth', oauth_token_secret: 'fake-secret' } });
    }
    if (path.endsWith('/photos/batch_destroy')) {
      this.photos = this.photos.filter((id) => !body.photo_ids.includes(id));
      return ok(null);
    }
    if (path === '/api/events' && method === 'GET') return ok({ contents: this.events, count: this.events.length });
    const saved = this.events.find((e) => path === `/api/events/${e.id}` && method === 'PUT');
    if (saved) return ok(Object.assign(saved, { name: query['event[name]'], date: isoDay(query['event[start_time]']!), repeat_annually: query['event[repeat_annually]'] === 'true' }));
    if (path === '/api/events') {
      const made = { id: 900 + this.events.length, name: query['event[name]']!, date: isoDay(query['event[start_time]']!), repeat_annually: query['event[repeat_annually]'] === 'true' };
      this.events.push(made);
      return ok(made);
    }
    if (path.startsWith('/api/events/holidays/')) return ok(this.holidays.map((h) => ({ ...h, repeat_annually: false })));
    if (path.endsWith('/addresses/list')) return ok(this.addresses);
    if (path.endsWith('/addresses/recipients')) return ok(this.recipients);
    if (path.endsWith('/addresses/create')) {
      // Seen live: a recipient is saved whatever the address and `validate` say.
      if (body.validate && !body.recipient && body.address.postal_code === '00001') return ok({ success: false, errors: { base: 'AddressInvalidOrPartiallyVerified' }, address: null });
      if (!body.recipient && !body.address.full_name.includes(' ')) return ok({ success: false, errors: { full_name: 'must include last name.' }, address: null });
      const address = { ...body.address, id: 50 };
      (body.recipient ? this.recipients : this.addresses).push(address);
      return ok({ success: true, errors: {}, address });
    }
    if (path === '/api/v2/products') {
      const envelope = (id: number, width: number, cents: number, is_available = true) => ({ id, base_type_id: 150, is_available, is_out_of_stock: false, size: { width, height: 5 }, base_price_cents: cents, is_printed: cents > 0 });
      return ok({ 'en-US': [{ id: 1, base_type_id: 1, size: { width: 7, height: 5 } }, envelope(5003, 7, 0), envelope(5103, 7, 25), envelope(5101, 5, 25)] });
    }
    if (path.endsWith('/cart/sync_item')) {
      this.cart = body.quantity === 0 ? null : { project: body.project_id, product: body.product_id, quantity: body.quantity, id: 77, envelope: body.envelope ?? this.cart?.envelope };
      return ok({});
    }
    if (path.endsWith('/cart/set_shipping_method')) this.shipping = Number(query.shipping_option_id);
    // Seen live: a country it does not know by this name gets the ZIP of Seattle, with a 200.
    if (path.endsWith('/cart/set_shipping_address')) this.zip = query.country === 'United States' ? query.postal_code! : '98101';
    if (path.endsWith('/cart/set_coupon') && query.coupon_code !== 'WRONG') this.coupon = query.coupon_code!;
    if (path.includes('/my/cart/')) return ok({ cart: this.cart && this.cartReply(this.cart) });
    if (path === '/api/layouts') return ok({ layouts: structuredClone(this.layouts) });
    if (path === '/api/layouts/cover_layouts_by_origin_tag_group') return ok({ layouts: structuredClone(this.coverLayouts) });
    if (path === '/api/v2/creation/generate_change_theme_preview') return ok({ preview: structuredClone(this.themed) });
    const art = path.startsWith('/api/stickers') ? STICKERS : path.startsWith('/api/backgrounds') ? BACKGROUNDS : undefined;
    if (art) return ok(path.endsWith('/recommended') ? { contents: art } : { contents: art.slice(Number(query.offset), Number(query.offset) + Number(query.limit)), count: art.length });
    if (!project) return json({ error: 'Not Found' }, 404);
    if (path.endsWith('/content')) return ok({ project: structuredClone(project) });
    if (path.endsWith('/project/update')) project.name = query.name!;
    if (path.endsWith('/add_photos')) {
      for (const id of body.photo_ids) if (this.photos.includes(id)) project.photos.push({ id, width: 1000, height: 2000 });
    }
    if (path.endsWith('/autofill')) return ok({ variations: [{ pages: this.laidOut(project) }] });
    if (path === `/api/projects/${project.id}`) {
      // Seen live: an event item sent with both the event it was read with and a date in the saved form is a server error.
      if (body.project.pages.some((p: Page) => p.content_items?.some((i) => i.event && i.date))) return json({ error: 'Application Error!' }, 500);
      // Seen live: so is a page whose first item stays a text in the old format.
      if (body.project.pages.some((p: Page) => p.content_items?.[0] && !p.content_items[0].text_document && project.pages.some((o) => o.content_items.some((i) => i.id === p.content_items[0]!.id && i.text && !i.text_document)))) return json({ error: 'Application Error!' }, 500);
      this.save(project, body.project);
    }
    return ok({});
  }

  // As autofill really answers: new items with `id: null`, the parts a save refuses, and no back cover.
  private laidOut(project: Project): Page[] {
    const background = { id: null, client_id: 'nb', type: 'page_background_item', overflow: 1, related_item_id: null, related_item_client_id: null, background: { id: 71, name: 'x' } };
    const style = { id: 4, client_id: 'st', opacity: 1, shape: { id: 9, name: 'square' } };
    const at = (position: number, background_: object | null, content_items: object[]) => ({ id: null, position, background: background_, content_items }) as unknown as Page;
    return [
      at(-1, background, [{ ...photoItem(0, project.photos[0]!.id), id: null, style, logo: { id: 6 } }, { ...textItem(0, 'Title'), id: null, style: { ...style, shape: null } }]),
      at(1, null, [{ id: null, client_id: 'x', type: 'page_sticker_item', sticker: { id: 81, url: 'u' } }]),
      at(21, background, []),
    ];
  }

  private save(project: Project, saved: { pages: any[]; photos: unknown[] }): void {
    let next = 2000;
    // A save names a picture by its id; Mixbook answers with all of it.
    const whole = (asset: { id: number }) => [...STICKERS, ...BACKGROUNDS].find((a) => a.id === asset.id) ?? asset;
    if ((saved as any).template) project.template = { ...project.template, id: (saved as any).template.id };
    project.pages = saved.pages.map((p): Page => {
      const old = project.pages.find((o) => o.id === p.id);
      if (!p.content_items) return old!;
      const content_items = p.content_items.map((i: any) => (i.id && !i.creator ? old!.content_items.find((o) => o.id === i.id)! : { ...i, ...(i.sticker ? { sticker: whole(i.sticker) } : {}), id: i.id ?? ++next, ...(i.date ? { date: isoDay(i.date) } : {}), ...(i.event_id ? { event: { id: i.event_id } } : {}), ...(i.start_date ? { start_date: isoDay(i.start_date) } : {}) }));
      const kept = p.background && !('style' in p.background) && !('background' in p.background);
      const background = kept ? (old?.background ?? null) : p.background && { ...p.background, background: p.background.background && whole(p.background.background) };
      return { id: p.id ?? ++next, position: p.position, background, content_items };
    });
  }

  private cartReply(c: NonNullable<FakeMixbook['cart']>) {
    const printed = c.envelope?.product_id === 5103 ? (c.envelope.recipient_address_ids?.length ?? c.quantity) : 0;
    const sub_items = c.envelope && [{ product_id: 5003, quantity: c.quantity - printed, total_price_cents: 0 }, { product_id: 5103, quantity: printed, total_price_cents: printed * 25 }];
    return {
      items: [{ id: c.id, product_id: c.product, project: { id: c.project, name: this.projects.get(c.project)!.name, pages_count: 20 }, quantity: c.quantity, sub_items, total_price_cents: 4657 * c.quantity, discounted_price_cents: 2794 * c.quantity }],
      shipping: { country: 'United States', postal_code: this.zip, options: [1, 11].map((id) => ({ id, name: id === 1 ? 'Standard' : 'Budget', is_selected: this.shipping === id, expected_delivery_phrase: 'by Dec 24', price_cents: 999 })) },
      coupon: this.coupon && { code: this.coupon, amount_cents: 1863, errors: [], banner_html: '<b>Sale</b>' },
      bill: { subtotal_cents: 2794, shipping_cents: 999, total_cents: 4176, currency: 'usd', tax: { amount_cents: 383 } },
    };
  }
}

/** Every tool, on a fresh client that is signed in through MIXBOOK_SESSION. */
export async function startTools(options?: TestHarnessOptions): Promise<{ h: TestHarness; client: MixbookClient; fake: FakeMixbook }> {
  process.env.MIXBOOK_SESSION = PAIR;
  const fake = new FakeMixbook().install();
  const client = new MixbookClient();
  vi.spyOn(client.fonts, 'outline').mockImplementation(async (_style, word) => ({ path: `M0 0L${word.length / 2} 0L0 -0.5Z`, whole: true }));
  // Every letter is half as wide as it is high.
  vi.spyOn(client.fonts, 'metrics').mockResolvedValue({ ascent: 0.8, descent: 0.2, width: (t) => t.length * 0.5 });
  const registrars = [registerHealthcheckTools, registerCatalogTools, registerPhotoTools, registerProjectTools, registerPageTools, registerDesignTools, registerCalendarTools, registerAddressTools, registerCartTools, registerOrderTools];
  const h = await createTestHarness((s) => registrars.forEach((register) => register(s, client)), options);
  return { h, client, fake };
}
