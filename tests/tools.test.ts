import { beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callConfirmed, confirmPreview, parseToolResult, textOf, type TestHarness } from '@chrischall/mcp-utils/test';
import type { MixbookClient } from '../src/client.js';
import { SECRETS, makeProject, json, photoItem, startTools, textItem, type FakeMixbook } from './_mixbook.js';

let h: TestHarness;
let client: MixbookClient;
let fake: FakeMixbook;
beforeEach(async () => {
  ({ h, client, fake } = await startTools());
  return () => h.close();
});

const run = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const result = await h.callTool(name, args);
  expect(textOf(result)).not.toMatch(new RegExp(SECRETS.join('|')));
  return result.isError ? { error: textOf(result) } : parseToolResult(result);
};
const confirmed = async (name: string, args: Record<string, unknown>): Promise<any> => parseToolResult(await callConfirmed(h, name, args));
const images = async (name: string, args: Record<string, unknown>) => (await h.callTool(name, args)).content.filter((c) => c.type === 'image');
const lastSave = () => fake.calls.filter((c) => c.method === 'PUT').at(-1)!.body;

describe('mixbook_healthcheck', () => {
  it('says who is signed in', async () => {
    expect(await run('mixbook_healthcheck')).toMatchObject({ ok: true, credential: { source: 'env', detail: { login: 'me@example.com' } } });
  });
  it.each([
    ['no_credential', () => void (delete process.env.MIXBOOK_SESSION, (process.env.MIXBOOK_DISABLE_BRIDGE = '1'))],
    ['credential_rejected', () => (fake.override = () => json({}, 401))],
    ['http', () => fake.on('sessions/current', () => json({}, 500))],
  ])('tells %s apart', async (kind, arrange) => {
    arrange();
    expect(await run('mixbook_healthcheck')).toMatchObject({ ok: false, error: { kind } });
  });
  it('leaves a failure it does not know to the shared classifier', async () => {
    client.query = () => Promise.reject(new Error('odd'));
    expect(await run('mixbook_healthcheck')).toMatchObject({ ok: false, error: { message: expect.stringContaining('odd') } });
  });
});

describe('the catalog', () => {
  it('lists the books on sale, cheapest first', async () => {
    const { books } = await run('mixbook_list_books');
    expect(books.map((b: any) => [b.product_id, b.shape])).toEqual([['69', 'landscape'], ['67', 'square'], ['71', 'portrait']]);
    expect(books[0]).toEqual({ product_id: '69', shape: 'landscape', inches: '11 x 8.5', cover: 'Matte Hardcover', paper: 'Semi-Gloss', price_usd: 34.99, pages_included: 20, extra_page_usd: 1.79, pages: '9 to 400' });
    expect((await run('mixbook_list_books', { shape: 'square' })).books).toHaveLength(1);
  });
  it('finds book designs, best sellers first, and leaves out cards', async () => {
    expect(await run('mixbook_search_themes')).toEqual({
      themes: [{ template_id: '302', theme: 'Blank', pages: 20, photos: 8 }, { template_id: '300', theme: 'Sunny', pages: 20, photos: 8 }, { template_id: '301', theme: 'Sunny', pages: 20, photos: 8 }],
      matches: 3,
      categories: ['All Photo Books', 'Travel Photo Books'],
    });
    const ids = async (args: object) => (await run('mixbook_search_themes', { ...args })).themes.map((t: any) => t.template_id);
    expect(await ids({ query: 'SUN' })).toEqual(['300', '301']);
    expect(await ids({ category: 'travel' })).toEqual(['300']);
    expect(await ids({ product_id: 69 })).toEqual(['301']);
    expect(await ids({ limit: 1 })).toEqual(['302']);
  });
  it('names the choices when a category or product is unknown', async () => {
    expect((await run('mixbook_search_themes', { category: 'cats' })).error).toMatch(/no book category[\s\S]*Travel Photo Books/);
    expect((await run('mixbook_search_themes', { product_id: 5 })).error).toMatch(/no photo book with product_id 5/);
  });
  it('shows covers, and leaves out one that will not load', async () => {
    fake.on('/302.jpg', () => new Response('', { status: 404 }));
    expect(await images('mixbook_search_themes', { show_covers: true })).toHaveLength(2);
  });
});

describe('photos', () => {
  it('lists them a page at a time, with pictures on request', async () => {
    expect(await run('mixbook_list_photos', { limit: 1 })).toEqual({ photos: [{ photo_id: 21, name: '21.jpg', taken: null, added: 'c' }], next_offset: 1 });
    expect(await run('mixbook_list_photos', { offset: 1 })).toEqual({ photos: [expect.objectContaining({ photo_id: 22 })] });
    expect(await images('mixbook_list_photos', { show: true })).toHaveLength(2);
    fake.on('MyPhotos', () => json({ data: { myPhotos: [{ id: 1, urls: null }] } }));
    expect(await images('mixbook_list_photos', { show: true })).toEqual([]);
  });

  describe('uploading', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xd9]);
    beforeEach(() => {
      const dir = join(process.env.HOME!, 'up');
      mkdirSync(dir, { recursive: true });
      for (const name of ['a.jpg', 'b.jpg']) writeFileSync(join(dir, name), jpeg);
      process.env.MIXBOOK_UPLOAD_DIR = dir;
    });
    it('uploads after a confirmation that names the files', async () => {
      const preview = await confirmPreview(h, 'mixbook_upload_photos', { photos: [{ path: 'a.jpg' }] });
      expect(JSON.stringify(preview)).toContain('Upload a.jpg to the Mixbook account');
      expect(fake.to('/upload/photo')).toEqual([]);
      expect(await confirmed('mixbook_upload_photos', { photos: [{ path: 'a.jpg' }, { path: 'b.jpg' }] })).toEqual({
        uploaded: [{ photo_id: 1002, name: 'a.jpg', width: 2400, height: 1600 }, { photo_id: 1003, name: 'b.jpg', width: 2400, height: 1600 }],
      });
      expect(fake.to('/upload/photo')[0]!.body).toMatchObject({ uid: '1', oauth_token: 'fake-oauth', oauth_token_secret: 'fake-secret', Filename: 'a.jpg' });
    });
    it('keeps the ids of the ones that worked when one fails', async () => {
      fake.on('/upload/photo', (c) => (c.body.Filename === 'a.jpg' ? json({}, 500) : undefined));
      expect(await confirmed('mixbook_upload_photos', { photos: [{ path: 'a.jpg' }, { path: 'b.jpg' }] })).toMatchObject({ uploaded: [{ name: 'b.jpg' }], failed: [{ file: 'a.jpg', error: expect.stringContaining('500') }] });
    });
    it('refuses a file outside the upload folder', async () => {
      expect((await run('mixbook_upload_photos', { photos: [{ path: '/etc/hosts' }] })).error).toBeDefined();
    });
  });

  it('deletes only after a confirmation', async () => {
    await confirmPreview(h, 'mixbook_delete_photos', { photo_ids: [21] });
    expect(fake.photos).toEqual([21, 22]);
    expect(await confirmed('mixbook_delete_photos', { photo_ids: [21] })).toEqual({ deleted: ['21'] });
    expect(fake.photos).toEqual([22]);
  });
});

describe('projects', () => {
  it('lists them', async () => {
    fake.projects.set(12, makeProject({ id: 12 }));
    fake.archived.add(11);
    expect((await run('mixbook_list_projects')).projects).toEqual([
      { project_id: 11, name: 'Summer', type: 'book', photos: 1, modified: 'm', archived: true },
      { project_id: 12, name: 'Summer', type: 'book', photos: 1, modified: 'm', ordered: true },
    ]);
    expect((await run('mixbook_list_projects', { filter: 'archived' })).projects).toHaveLength(1);
  });

  it('shows the pages in reading order, with the cover', async () => {
    const book = await run('mixbook_get_project', { project_id: '11' });
    expect(book).toMatchObject({ name: 'Summer', product: 'Matte Hardcover', theme: 'Sunny', pages: 20, photo_slots: 2, photos_placed: 0, photo_ids: [21] });
    expect(book.contents).toEqual([
      { page: 'front cover', texts: [{ item_id: 102, text: 'Year in\nReview', font: 'Futura', size: 18 }], photo_slots: [{ item_id: 103, photo_id: null, shape: 1.5 }] },
      { page: 'page 1', texts: [], photo_slots: [{ item_id: 104, photo_id: null, shape: 1.5 }] },
      { page: 'spine', texts: [{ item_id: 101, text: '', font: 'Futura', size: 18 }], photo_slots: [] },
    ]);
    expect(await images('mixbook_get_project', { project_id: 11 })).toEqual([expect.objectContaining({ mimeType: 'image/png' })]);
    expect((await run('mixbook_get_project', { project_id: 5 })).error).toMatch(/HTTP 404/);
  });

  it('copes with a project Mixbook has no cover or product name for, and an unusual page', async () => {
    fake.projects.set(11, makeProject({ intended_product: { id: 67, marketing_name: 'Book' }, pages: [{ id: 1, position: -4, background: null, content_items: [textItem(1, 'x')] }] }));
    fake.on('ProjectQuery', () => json({ data: { project: null } }));
    expect(await run('mixbook_get_project', { project_id: 11 })).toMatchObject({ product: 'Book', contents: [{ page: 'inside cover -4' }] });
  });

  it('creates a book and lays the photos out', async () => {
    const made = await run('mixbook_create_book', { product_id: 67, template_id: 300, title: 'Trip', photo_ids: [21, '22'] });
    expect(made).toEqual({ project_id: 12, name: 'Trip', book: '8.5 x 8.5 in Matte Hardcover, Semi-Gloss', theme: 'Sunny', pages: 21, photo_slots: 1, photos_placed: 1 });
    expect(fake.to('CreateProject')[0]!.body.variables).toEqual({ productId: 67, templateId: 300, tagGroupId: 1800, origin: 'app', photoIds: ['21', '22'], quantity: 1, title: 'Trip' });
  });

  it('saves a layout the way Mixbook accepts it', async () => {
    await run('mixbook_create_book', { product_id: 67, template_id: 300, title: 'Trip', photo_ids: [21] });
    const { trigger, project } = lastSave();
    expect(trigger).toBe('autofill');
    expect(project).toMatchObject({ modified_at: '2026-12-15T18:00:00.000Z', photos: [{ id: 21 }], stickers: [{ id: 80 }, { id: 81 }], backgrounds: [{ id: 70 }, { id: 71 }], creator: { id: 1 }, template: { id: 300 }, intended_product: { id: 67 } });
    const [cover, one, added, ...kept] = project.pages;
    expect(cover).toMatchObject({ id: 499, client_id: 'page-499', position: -1 });
    expect(Object.keys(cover.background).sort()).toEqual(['background', 'client_id', 'creator']);
    const [photo, text] = cover.content_items;
    expect(photo).not.toHaveProperty('id');
    expect(photo).not.toHaveProperty('logo');
    expect(photo).toMatchObject({ logo_id: 6, photo: { id: 21 }, creator: { id: 1 }, style: { opacity: 1, shape: { id: 9 } } });
    expect(photo.style).not.toHaveProperty('id');
    expect(photo.client_id).not.toBe('p0');
    expect(text.style.shape).toBeNull();
    expect(one).toMatchObject({ id: 501, background: null, content_items: [{ sticker: { id: 81 } }] });
    expect(added).not.toHaveProperty('id');
    // The pages the layout leaves out, such as the back cover, must be named or they would be deleted.
    expect(kept).toHaveLength(21);
    expect(kept).toContainEqual({ id: 498, client_id: 'page-498' });
  });

  it('leaves the slots empty when asked, or when there are no photos', async () => {
    expect(await run('mixbook_create_book', { product_id: 67, template_id: 300, title: 'Trip', photo_ids: [21], autofill: false })).toMatchObject({ photos_placed: 0 });
    expect(await run('mixbook_create_book', { product_id: 67, template_id: 300, title: 'Trip' })).toMatchObject({ photos_placed: 0 });
    expect(fake.to('/autofill')).toEqual([]);
  });

  it('checks the product and the design before it creates anything', async () => {
    const error = async (product_id: number, template_id: number) => (await run('mixbook_create_book', { product_id, template_id, title: 'T' })).error;
    expect(await error(99, 300)).toMatch(/no photo book with product_id 99/);
    expect(await error(67, 900)).toMatch(/no book design with template_id 900/);
    expect(await error(67, 301)).toMatch(/"Sunny" does not fit the 8.5 x 8.5 in/);
    expect(fake.to('CreateProject')).toEqual([]);
  });

  it('reports a refusal, and never loses the id of a book that was made', async () => {
    fake.on('/autofill', () => json({}, 500));
    expect((await run('mixbook_create_book', { product_id: 67, template_id: 300, title: 'T', photo_ids: [21] })).error).toMatch(/the book was made \(project 12\)[\s\S]*Do not create it again/);
    fake.on('CreateProject', () => json({ data: { createProject: { project: null, errors: ['Request Failed'] } } }));
    expect((await run('mixbook_create_book', { product_id: 67, template_id: 300, title: 'T' })).error).toMatch(/did not create the book/);
  });

  it('adds photos, and names the ones that are not on the account', async () => {
    expect(await run('mixbook_add_photos', { project_id: 11, photo_ids: [22] })).toEqual({ project_id: '11', photos_in_project: 2 });
    expect(await run('mixbook_add_photos', { project_id: 11, photo_ids: [5] })).toEqual({ project_id: '11', photos_in_project: 2, not_added: ['5'] });
  });

  it('lays out an untouched book after a confirmation', async () => {
    await confirmPreview(h, 'mixbook_autofill', { project_id: 11 });
    expect(fake.to('/autofill')).toEqual([]);
    expect(await confirmed('mixbook_autofill', { project_id: 11 })).toMatchObject({ project_id: '11', photos_placed: 1 });
  });

  // Seen live: laying out a filled book placed only its one new photo, removed the two others and reset the title.
  it('refuses to lay out a book that has photos in it, or none to place', async () => {
    fake.projects.set(11, makeProject({ pages: [{ id: 1, position: 1, background: null, content_items: [photoItem(1, 21)] }] }));
    expect((await run('mixbook_autofill', { project_id: 11 })).error).toMatch(/already has photos on its pages/);
    fake.projects.set(11, makeProject({ photos: [] }));
    expect((await run('mixbook_autofill', { project_id: 11 })).error).toMatch(/no photos to lay out/);
    expect(fake.to('/autofill')).toEqual([]);
  });

  it('changes one text, with the word positions Mixbook prints from, and nothing else', async () => {
    expect(await run('mixbook_set_text', { project_id: 11, item_id: 102, text: 'Our Year' })).toEqual({ project_id: '11', page: 'front cover', item_id: '102', text: 'Our Year', previous_text: 'Year in\nReview', size: 18 });
    const { trigger, project } = lastSave();
    expect(trigger).toBe('autosave');
    expect(project.pages).toHaveLength(23);
    const full = project.pages.filter((p: any) => p.content_items);
    expect(full).toHaveLength(1);
    expect(full[0]).toMatchObject({ id: 499, position: -1, background: { id: 899, client_id: 'b-1' } });
    expect(full[0].content_items[0]).toMatchObject({ id: 102, creator: { id: 1 }, text_document: { flow: [{ o: 0, l: 3 }, { o: 4, l: 4 }] } });
    expect(full[0].content_items[1]).toEqual({ id: 103, client_id: 'p103', type: 'page_photo_item' });
  });

  it('says when it made the text smaller, and changes nothing when it cannot fit', async () => {
    expect(await run('mixbook_set_text', { project_id: 11, item_id: 102, text: 'one two three four five six seven eight nine ten eleven twelve' })).toMatchObject({ size: expect.any(Number), note: expect.stringContaining('instead of 18') });
    const saves = fake.calls.filter((c) => c.method === 'PUT').length;
    expect((await run('mixbook_set_text', { project_id: 11, item_id: 102, text: 'word '.repeat(500) })).error).toMatch(/does not fit/);
    expect((await run('mixbook_set_text', { project_id: 11, item_id: 103, text: 'x' })).error).toMatch(/no text with item id 103/);
    expect(fake.calls.filter((c) => c.method === 'PUT')).toHaveLength(saves);
  });

  it('edits a page that has no background', async () => {
    fake.projects.set(11, makeProject({ pages: [{ id: 1, position: 1, background: null, content_items: [textItem(1, 'x')] }] }));
    await run('mixbook_set_text', { project_id: 11, item_id: 1, text: 'y' });
    expect(lastSave().project.pages[0].background).toBeNull();
  });

  it('puts a photo in a slot, filling it from the center', async () => {
    expect(await run('mixbook_set_photo', { project_id: 11, item_id: 103, photo_id: 21 })).toEqual({ project_id: '11', page: 'front cover', item_id: '103', photo_id: 21, previous_photo_id: null });
    // 3:2 in a 3:2 slot: an exact fit.
    const placed = () => lastSave().project.pages.find((p: any) => p.content_items).content_items.find((i: any) => i.creator);
    expect(placed()).toMatchObject({ photo: { id: 21 }, image_height: 0.4, image_offset_y: 0, image_rotation: 0 });
    expect(placed().image_width).toBeCloseTo(0.6);
    // 1:2 is added to the project first, then cropped at the top and bottom.
    expect(await run('mixbook_set_photo', { project_id: 11, item_id: 103, photo_id: 22 })).toMatchObject({ photo_id: 22, previous_photo_id: 21 });
    expect(placed()).toMatchObject({ image_width: 0.6, image_height: 1.2, image_offset_x: 0, image_offset_y: expect.closeTo(-0.4) });
  });

  it('refuses a photo or slot that is not there', async () => {
    expect((await run('mixbook_set_photo', { project_id: 11, item_id: 103, photo_id: 5 })).error).toMatch(/photo 5 is not on this account/);
    expect((await run('mixbook_set_photo', { project_id: 11, item_id: 102, photo_id: 21 })).error).toMatch(/no photo slot with item id 102/);
  });

  it('renames, archives and restores', async () => {
    expect(await run('mixbook_rename_project', { project_id: 11, name: 'Winter' })).toEqual({ project_id: '11', name: 'Winter', previous_name: 'Summer' });
    expect(await run('mixbook_archive_project', { project_id: 11 })).toEqual({ project_id: '11', archived: true });
    expect(fake.archived.has(11)).toBe(true);
    expect(await run('mixbook_restore_project', { project_id: 11 })).toEqual({ project_id: '11', archived: false });
    expect((await run('mixbook_restore_project', { project_id: 5 })).error).toMatch(/did not restore the project/);
  });
});

describe('the cart', () => {
  it('is empty at first', async () => {
    expect(await run('mixbook_get_cart')).toEqual({ items: [], note: 'The cart is empty.' });
    expect((await run('mixbook_apply_coupon', { code: 'X' })).error).toMatch(/cart is empty/);
  });

  it('takes a book after a confirmation that counts the empty slots, and shows the total', async () => {
    expect(JSON.stringify(await confirmPreview(h, 'mixbook_add_to_cart', { project_id: 11 }))).toMatch(/Put 1 x \\"Summer\\" in the Mixbook cart.*"empty_photo_slots":2/);
    expect(fake.cart).toBeNull();
    expect(await confirmed('mixbook_add_to_cart', { project_id: 11 })).toEqual({
      items: [{ cart_item_id: 77, project_id: 11, name: 'Summer', product_id: 67, quantity: 1, price_usd: 46.57, after_coupon_usd: 27.94 }],
      coupon: { code: 'WELCOME', saves_usd: 18.63 },
      shipping: [{ shipping_option_id: 1, name: 'Standard', arrives: 'by Dec 24', price_usd: 9.99, selected: true }, { shipping_option_id: 11, name: 'Budget', arrives: 'by Dec 24', price_usd: 9.99 }],
      total: { items_usd: 27.94, shipping_usd: 9.99, tax_usd: 3.83, total_usd: 41.76, currency: 'usd' },
      note: expect.stringContaining('Nothing is ordered'),
    });
  });

  it('changes the quantity of a book that is in it', async () => {
    await confirmed('mixbook_add_to_cart', { project_id: 11 });
    expect(JSON.stringify(await confirmPreview(h, 'mixbook_add_to_cart', { project_id: 11, quantity: 3 }))).toMatch(/from 1 to 3/);
    await confirmed('mixbook_add_to_cart', { project_id: 11, quantity: 3 });
    expect(fake.to('sync_item').at(-1)!.body).toEqual({ project_id: 11, product_id: 67, quantity: 3, cart_item_id: 77 });
  });

  it('leaves the empty slots out of the confirmation when there are none', async () => {
    const pages = makeProject().pages.filter((p) => !p.content_items.some((i) => i.type === 'page_photo_item'));
    fake.projects.set(11, makeProject({ pages }));
    expect(JSON.stringify(await confirmPreview(h, 'mixbook_add_to_cart', { project_id: 11 }))).not.toContain('empty_photo_slots');
  });

  // Seen live: Mixbook put a 3-page book in the cart although the product takes 9 or more.
  it('refuses a book too short to print, and anything that is not a book', async () => {
    fake.projects.set(11, makeProject({ pages: makeProject().pages.slice(0, 7) }));
    expect((await run('mixbook_add_to_cart', { project_id: 11 })).error).toMatch(/has 4 pages, and the .* takes 9 to 400/);
    fake.projects.set(11, makeProject({ intended_product: { id: 700 } }));
    expect((await run('mixbook_add_to_cart', { project_id: 11 })).error).toMatch(/not a photo book/);
    expect(fake.to('sync_item')).toEqual([]);
  });

  describe('with a book in it', () => {
    beforeEach(() => void (fake.cart = { project: 11, product: 67, quantity: 1, id: 77 }));

    it('gives the book back after a confirmation', async () => {
      await confirmPreview(h, 'mixbook_remove_from_cart', { cart_item_id: 77 });
      expect(fake.cart).not.toBeNull();
      expect(await confirmed('mixbook_remove_from_cart', { cart_item_id: 77 })).toMatchObject({ items: [] });
      expect((await run('mixbook_remove_from_cart', { cart_item_id: 77 })).error).toMatch(/not in the cart/);
    });
    it('says when the item did not go', async () => {
      fake.on('sync_item', () => json({ data: {} }));
      expect(textOf(await callConfirmed(h, 'mixbook_remove_from_cart', { cart_item_id: 77 }))).toMatch(/still in the cart/);
    });
    it('changes the shipping method', async () => {
      expect((await run('mixbook_set_shipping_method', { shipping_option_id: 11 })).shipping[1]).toMatchObject({ name: 'Budget', selected: true });
      expect((await run('mixbook_set_shipping_method', { shipping_option_id: 5 })).error).toMatch(/no shipping option 5[\s\S]*1 \(Standard\), 11 \(Budget\)/);
    });
    it('applies a coupon, and notices one that Mixbook ignored', async () => {
      expect(await run('mixbook_apply_coupon', { code: 'SAVE' })).toMatchObject({ coupon: { code: 'SAVE' }, previous_coupon: 'WELCOME' });
      expect((await run('mixbook_apply_coupon', { code: 'WRONG' })).error).toMatch(/did not accept the coupon WRONG[\s\S]*still has SAVE/);
      fake.coupon = null;
      expect((await run('mixbook_apply_coupon', { code: 'WRONG' })).error).toMatch(/has no coupon/);
      expect(await run('mixbook_apply_coupon', { code: 'SAVE' })).toMatchObject({ previous_coupon: null });
    });
    it('copes with a cart that has no shipping, coupon or bill yet', async () => {
      const item = { id: 77, product_id: 67, project: { id: 11, name: 'S' }, quantity: 1, total_price_cents: 1, discounted_price_cents: 1 };
      fake.on('cart/show', () => json({ data: { cart: { items: [item], bill: { subtotal_cents: 1, shipping_cents: 0, total_cents: 1, currency: 'usd' } } } }));
      expect(await run('mixbook_get_cart')).toMatchObject({ shipping: [], total: { tax_usd: 0 } });
      expect((await run('mixbook_set_shipping_method', { shipping_option_id: 1 })).error).toMatch(/It has none/);
      fake.on('cart/show', () => json({ data: null }));
      expect(await run('mixbook_get_cart')).toMatchObject({ items: [] });
    });
  });
});

it('lists orders', async () => {
  const order = { id: '1', createdAt: 'c', deliveredAt: null, deliveryExpectedAt: 'e', totalPriceCents: 4176, currency: { abbreviation: 'USD' }, isCancelled: false, shoppingCart: { items: [{ project: { baseType: 'BOOK' }, fullPriceCents: 1 }, { project: null, fullPriceCents: 1 }] } };
  fake.orders = [order, { ...order, deliveredAt: 'd', currency: null, shoppingCart: null }, { ...order, isCancelled: true }];
  const { orders } = await run('mixbook_list_orders');
  expect(orders.map((o: any) => o.status)).toEqual(['not delivered yet', 'delivered', 'canceled']);
  expect(orders[0]).toEqual({ order_id: '1', placed: 'c', status: 'not delivered yet', expected: 'e', total: 41.76, currency: 'USD', items: ['book', null] });
  expect(orders[1]).toMatchObject({ delivered: 'd', items: [] });
});
