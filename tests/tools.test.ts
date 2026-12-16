import { beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callConfirmed, confirmPreview, parseToolResult, textOf, type TestHarness } from '@chrischall/mcp-utils/test';
import type { MixbookClient } from '../src/client.js';
import { SECRETS, makeProject, json, page, photoItem, startTools, textItem, type FakeMixbook } from './_mixbook.js';

const CALENDAR = { id: 700, marketing_name: 'Wall', width: 11, height: 8.5, effective_aspect_ratio: 11 / 8.5 };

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
    const { products, matches } = await run('mixbook_list_products');
    expect(matches).toBe(3);
    expect(products.map((b: any) => [b.product_id, b.shape])).toEqual([['69', 'landscape'], ['67', 'square'], ['71', 'portrait']]);
    expect(products[0]).toEqual({ product_id: '69', name: '11 x 8.5 in Matte Hardcover, Semi-Gloss', shape: 'landscape', price_usd: 34.99, pages: '9 to 400', pages_included: 20, extra_page_usd: 1.79 });
    expect((await run('mixbook_list_products', { shape: 'square' })).products).toHaveLength(1);
  });
  it('lists the other products, with the quantities a card is sold in', async () => {
    const names = async (args: object) => (await run('mixbook_list_products', { ...args })).products.map((p: any) => p.name);
    expect(await run('mixbook_list_products', { type: 'card', query: 'flat SIGNATURE' })).toEqual({
      products: [{ product_id: '300', name: '7 x 5 in Flat Card, Signature Matte, Square corners', shape: 'landscape', price_usd: 2.51, smallest_quantity: 5, largest_quantity: 10, price_at_largest_usd: 2.44 }],
      matches: 1,
    });
    expect(await names({ type: 'card', query: 'folded' })).toEqual(['7 x 5 in Folded Card, Gold foil, magnet']);
    expect(await names({ type: 'calendar' })).toEqual(['11 x 8.5 in Wall Calendar']);
    expect(await names({ type: 'canvas' })).toEqual(['10 x 8 in Canvas Print, Personal']);
    expect(await names({ type: 'poster' })).toEqual(['14 x 11 in Glossy Poster Print']);
    expect(await names({ type: 'label' })).toEqual([]);
  });
  it('finds book designs, best sellers first, and leaves out the rest', async () => {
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
    expect(await ids({ type: 'card', category: 'holiday' })).toEqual(['900']);
    expect(await run('mixbook_search_themes', { product_id: 3001 })).toEqual({ themes: [{ template_id: '950', theme: 'Plain' }], matches: 1 });
  });
  it('names the choices when a category or product is unknown', async () => {
    expect((await run('mixbook_search_themes', { category: 'cats' })).error).toMatch(/no book category[\s\S]*Travel Photo Books/);
    expect((await run('mixbook_search_themes', { type: 'canvas', category: 'cats' })).error).toMatch(/no canvas category[\s\S]*has no categories/);
    expect((await run('mixbook_search_themes', { product_id: 5 })).error).toMatch(/sells nothing with product_id 5/);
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
    expect(book).toMatchObject({ name: 'Summer', product: 'Matte Hardcover', theme: 'Sunny', pages: 20, photo_slots: 2, photos_placed: 0, photo_ids: [21], photos: [{ photo_id: 21 }] });
    expect(book.contents).toEqual([
      { page: 'front cover', texts: [{ item_id: 102, text: 'Year in\nReview', font: 'Futura', size: 18 }], photo_slots: [{ item_id: 103, photo_id: null, shape: 1.5 }] },
      { page: 'page 1', texts: [], photo_slots: [{ item_id: 104, photo_id: null, shape: 1.5 }] },
      { page: 'spine', texts: [{ item_id: 101, text: '', font: 'Futura', size: 18 }], photo_slots: [] },
    ]);
    expect(await images('mixbook_get_project', { project_id: 11 })).toEqual([expect.objectContaining({ mimeType: 'image/png' })]);
    expect((await run('mixbook_get_project', { project_id: 5 })).error).toMatch(/HTTP 404/);
  });

  it('copes with a project Mixbook has no cover or product name for, and an unusual page', async () => {
    fake.projects.set(11, makeProject({ intended_product: { id: 67, marketing_name: 'Book', width: 8.5, height: 8.5, effective_aspect_ratio: 1 }, pages: [{ id: 1, position: -4, background: null, content_items: [textItem(1, 'x')] }] }));
    fake.on('ProjectQuery', () => json({ data: { project: null } }));
    expect(await run('mixbook_get_project', { project_id: 11 })).toMatchObject({ product: 'Book', contents: [{ page: 'front inside jacket' }] });
    fake.projects.set(11, makeProject({ pages: [-9, -2, -7, -6, -1].map((p) => page(p, [textItem(-p, 'x')])) }));
    expect((await run('mixbook_get_project', { project_id: 11 })).contents.map((c: any) => c.page)).toEqual(['front cover', 'front inside', 'back inside', 'page -9', 'back cover']);
  });

  it('creates a book and lays the photos out', async () => {
    const made = await run('mixbook_create_project', { product_id: 67, template_id: 300, title: 'Trip', photo_ids: [21, '22'] });
    expect(made).toEqual({ project_id: 12, name: 'Trip', product: '8.5 x 8.5 in Matte Hardcover, Semi-Gloss', theme: 'Sunny', pages: 21, photo_slots: 1, photos_placed: 1, photos_not_placed: 1 });
    expect(fake.to('CreateProject')[0]!.body.variables).toEqual({ productId: 67, templateId: 300, tagGroupId: 1800, origin: 'app', photoIds: ['21', '22'], quantity: 1, title: 'Trip' });
  });

  it('saves a layout the way Mixbook accepts it', async () => {
    await run('mixbook_create_project', { product_id: 67, template_id: 300, title: 'Trip', photo_ids: [21] });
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
    expect(await run('mixbook_create_project', { product_id: 67, template_id: 300, title: 'Trip', photo_ids: [21], place_photos: false })).toMatchObject({ photos_placed: 0 });
    expect(await run('mixbook_create_project', { product_id: 67, template_id: 300, title: 'Trip' })).toMatchObject({ photos_placed: 0 });
    expect(fake.to('/autofill')).toEqual([]);
  });

  it('checks the product and the design before it creates anything', async () => {
    const error = async (product_id: number, template_id: number) => (await run('mixbook_create_project', { product_id, template_id, title: 'T' })).error;
    expect(await error(99, 300)).toMatch(/sells nothing with product_id 99/);
    expect(await error(67, 5)).toMatch(/no design with template_id 5/);
    expect(await error(67, 900)).toMatch(/"A card" \(900\) does not fit/);
    expect(await error(67, 301)).toMatch(/"Sunny" \(301\) does not fit the 8.5 x 8.5 in/);
    expect(fake.to('CreateProject')).toEqual([]);
  });

  it('reports a refusal, and never loses the id of a book that was made', async () => {
    fake.on('/autofill', () => json({}, 500));
    expect((await run('mixbook_create_project', { product_id: 67, template_id: 300, title: 'T', photo_ids: [21] })).error).toMatch(/the project was made \(12\)[\s\S]*Do not create it again/);
    fake.on('CreateProject', () => json({ data: { createProject: { project: null, errors: ['Request Failed'] } } }));
    expect((await run('mixbook_create_project', { product_id: 67, template_id: 300, title: 'T' })).error).toMatch(/did not create the project/);
  });

  // Seen live: Mixbook's own layout answers a server error for everything but a book.
  it('places the photos itself in anything that is not a book', async () => {
    fake.made[700] = { intended_product: { ...CALENDAR }, pages: [page(-1272, []), page(-1271, [photoItem(2, null)]), page(-1, [photoItem(1, null)])] };
    expect(await run('mixbook_create_project', { product_id: 700, template_id: 951, title: 'Year', photo_ids: [21, 22] })).toEqual({
      project_id: 12, name: 'Year', product: '11 x 8.5 in Wall Calendar', theme: 'Plain', pages: 3, photo_slots: 2, photos_placed: 2,
    });
    expect(fake.to('/autofill')).toEqual([]);
    expect(fake.to('CreateProject')[0]!.body.variables).toMatchObject({ tagGroupId: 500 });
    expect((await run('mixbook_get_project', { project_id: 12 })).contents.map((c: any) => [c.page, c.photo_slots[0].photo_id])).toEqual([['front cover', 21], ['January 2027 picture', 22]]);
    // A wall print has no category, so its own first tag is used.
    await run('mixbook_create_project', { product_id: 3001, template_id: 950, title: 'Wall' });
    expect(fake.to('CreateProject').at(-1)!.body.variables).toMatchObject({ tagGroupId: 1250 });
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
    fake.projects.set(11, makeProject({ pages: [page(-1, [])] }));
    expect((await run('mixbook_autofill', { project_id: 11 })).error).toMatch(/only photo books[\s\S]*mixbook_place_photos/);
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

  // Seen live: each page holds its own half, and both name the other.
  it('changes both halves of a picture across two pages, which is one slot', async () => {
    const half = (id: number, other: number, rel_x: number) => photoItem(id, null, { rel_x, rel_width: 2, related_item_id: other });
    fake.projects.set(11, makeProject({ pages: [page(3, [half(2, 1, -0.5)]), page(2, [half(1, 2, 0.5)])] }));
    const { photo_slots, contents } = await run('mixbook_get_project', { project_id: 11 });
    expect(photo_slots).toBe(1);
    expect(contents).toEqual([{ page: 'page 2', texts: [], photo_slots: [{ item_id: 1, photo_id: null, shape: 5, across_two_pages: true }] }]);
    await run('mixbook_set_photo', { project_id: 11, item_id: 1, photo_id: 21 });
    expect(fake.projects.get(11)!.pages.flatMap((p) => p.content_items.map((i) => i.photo))).toEqual([{ id: 21 }, { id: 21 }]);
    // A link to something that is gone.
    fake.projects.set(11, makeProject({ pages: [page(2, [half(1, 9, 0.5)])] }));
    expect(await run('mixbook_set_photo', { project_id: 11, item_id: 1, photo_id: 21 })).toMatchObject({ photo_id: 21 });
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

describe('placing photos', () => {
  const wide = { width: 3000, height: 2000 };
  const tall = { width: 2000, height: 3000 };
  const onPage = (position: number) => fake.projects.get(11)!.pages.find((p) => p.position === position)!.content_items.map((i) => i.photo?.id);

  it('fills the empty slots in reading order, wide photos in wide slots, and changes nothing else', async () => {
    const narrow = { rel_width: 0.3, rel_height: 0.6 };
    fake.projects.set(11, makeProject({
      photos: [{ id: 1, ...wide }, { id: 2, ...wide }, { id: 3, ...tall }, { id: 4, ...wide }, { id: 5, ...wide }],
      pages: [page(2, [photoItem(13, null)]), page(1, [photoItem(11, null, narrow), textItem(9, 'x'), photoItem(12, null)]), page(-1, [photoItem(10, 1)])],
    }));
    expect(await run('mixbook_place_photos', { project_id: 11 })).toEqual({ project_id: '11', placed_now: 3, pages: 2, photo_slots: 4, photos_placed: 4, photos_not_placed: 1 });
    expect([onPage(-1), onPage(1), onPage(2)]).toEqual([[1], [3, undefined, 2], [4]]);
    expect((await run('mixbook_place_photos', { project_id: 11 })).error).toMatch(/no empty photo slot/);
  });

  it('adds photos to the project first, and refuses ones that are not on the account or are placed already', async () => {
    expect(await run('mixbook_place_photos', { project_id: 11, photo_ids: [21, 22] })).toMatchObject({ placed_now: 2, photos_placed: 2 });
    expect(fake.to('add_photos')[0]!.body).toEqual({ photo_ids: [22] });
    expect((await run('mixbook_place_photos', { project_id: 11, photo_ids: [21] })).error).toMatch(/every photo of this project is on a page/);
    expect((await run('mixbook_place_photos', { project_id: 11, photo_ids: [5] })).error).toMatch(/not on this account: 5/);
  });

  it('adds pages in twos, in the style of the same side of the book, and says what they cost', async () => {
    const photos = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, ...wide }));
    const pages = [
      page(-1, []), page(1, [photoItem(1, 1), textItem(2, 'Caption')]), page(2, [photoItem(3, 1), photoItem(4, 1)]), page(3, [photoItem(5, 1, { related_item_id: 99 })]),
      ...Array.from({ length: 17 }, (_, i) => page(i + 4, [])),
    ];
    fake.projects.set(11, makeProject({ photos, pages }));
    expect(await confirmed('mixbook_place_photos', { project_id: 11, add_pages: true })).toEqual({
      project_id: '11', placed_now: 5, pages_added: 4, pages_above_included: 4, extra_pages_usd: 7.16, pages: 24, photo_slots: 9, photos_placed: 9,
    });
    // Page 21 is a right page with one photo, 22 a left page with two, and so on until the photos run out.
    expect([21, 22, 23, 24].map(onPage)).toEqual([[2], [3, 4], [5], [6]]);
    const { project } = lastSave();
    expect(project.pages.at(-1)).toMatchObject({ position: 24, background: { background: { id: 70 } }, creator: { id: 1 } });
    expect(project.pages.at(-1)).not.toHaveProperty('id');
    expect(project.pages.at(-1).content_items[0]).not.toHaveProperty('id');
  });

  it('asks before it adds pages that cost extra, and changes nothing until then', async () => {
    const photos = [1, 2].map((id) => ({ id, ...wide }));
    const book = (inside: number) => makeProject({ photos, pages: [page(1, [photoItem(1, 1)]), ...Array.from({ length: inside - 1 }, (_, i) => page(i + 2, []))] });
    fake.projects.set(11, book(20));
    const args = { project_id: 11, photo_ids: [2, 22, 22], add_pages: true };
    expect(JSON.stringify(await confirmPreview(h, 'mixbook_place_photos', args))).toMatch(/Add 2 pages to \\"Summer\\" for photos that have no slot, which adds \$3\.58 to the price of each copy/);
    expect(fake.to('add_photos')).toEqual([]);
    expect(fake.projects.get(11)!.pages).toHaveLength(20);
    expect(await confirmed('mixbook_place_photos', args)).toMatchObject({ placed_now: 2, pages_added: 2, extra_pages_usd: 3.58 });
    // Only the pages above the included number are in the price.
    fake.projects.set(11, book(19));
    expect(JSON.stringify(await confirmPreview(h, 'mixbook_place_photos', { project_id: 11, add_pages: true }))).toMatch(/adds \$1\.79 /);
    // A book that is above it already: the preview gives the increase, not the sum.
    fake.projects.set(11, book(30));
    expect(JSON.stringify(await confirmPreview(h, 'mixbook_place_photos', { project_id: 11, add_pages: true }))).toMatch(/adds \$3\.58 /);
  });

  it('uses a page of the other side when it has to, and stops at the most pages the book can have', async () => {
    const photos = [1, 2].map((id) => ({ id, ...wide }));
    const pages = [page(1, [photoItem(1, 1)]), ...Array.from({ length: 398 }, (_, i) => page(i + 2, []))];
    fake.projects.set(11, makeProject({ photos, pages }));
    expect((await run('mixbook_place_photos', { project_id: 11, add_pages: true })).error).toMatch(/no empty photo slot/);
    fake.projects.set(11, makeProject({ photos, pages: pages.slice(0, 2) }));
    expect(await run('mixbook_place_photos', { project_id: 11, add_pages: true })).toMatchObject({ pages_added: 2, pages_above_included: 0, extra_pages_usd: 0 });
    expect([3, 4].map(onPage)).toEqual([[2], []]);
  });

  it('copies the page with the fewest slots when there are fewer photos than any page holds', async () => {
    const photos = [1, 2].map((id) => ({ id, ...wide }));
    const slots = (from: number, n: number) => Array.from({ length: n }, (_, i) => photoItem(from + i, 1));
    fake.projects.set(11, makeProject({ photos, pages: [page(1, slots(1, 3)), page(2, []), page(3, slots(11, 2)), page(4, slots(21, 2)), page(5, slots(31, 4)), page(6, [])] }));
    await run('mixbook_place_photos', { project_id: 11, add_pages: true });
    expect([7, 8].map(onPage)).toEqual([[2], []]);
    expect(lastSave().project.pages.at(-2).content_items[0]).toMatchObject({ rel_width: 0.6 });
  });

  it('adds no pages to anything that is not a book, or to a book without a page to copy', async () => {
    fake.projects.set(11, makeProject({ intended_product: CALENDAR, pages: [page(-1, [])] }));
    expect((await run('mixbook_place_photos', { project_id: 11, add_pages: true })).error).toMatch(/only a photo book[\s\S]*take 0 of the 1 photos/);
    fake.projects.set(11, makeProject({ pages: [page(-1, [])] }));
    expect((await run('mixbook_place_photos', { project_id: 11, add_pages: true })).error).toMatch(/no empty photo slot/);
  });
});

describe('mixbook_show_pages', () => {
  it('draws the pages asked for, by number or name', async () => {
    const result = await h.callTool('mixbook_show_pages', { project_id: 11, pages: ['Front Cover', 2, '1'] });
    expect(parseToolResult(result)).toEqual({ project_id: '11', pages: [{ page: 'front cover' }, { page: 'page 2' }, { page: 'page 1' }] });
    const shown = result.content.filter((c) => c.type === 'image');
    expect(shown.map((c) => c.mimeType)).toEqual(['image/png', 'image/png', 'image/png']);
    // The header of a PNG has its width and height.
    const png = Buffer.from(shown[0]!.data as string, 'base64');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([800, 800]);
  });
  it('says what it could not draw, and names the pages when one is not there', async () => {
    fake.projects.set(11, makeProject({ intended_product: CALENDAR, pages: [page(-2, [{ ...photoItem(1, null), type: 'page_logo_item' }]), page(-11271, [])] }));
    expect(await run('mixbook_show_pages', { project_id: 11, pages: ['back cover'] })).toMatchObject({ pages: [{ page: 'back cover', not_drawn: ['the Mixbook logo'] }] });
    expect((await run('mixbook_show_pages', { project_id: 11, pages: [3] })).error).toMatch(/no page called "3"[\s\S]*It has: November 2027 picture, back cover/);
  });
  it('asks Mixbook for the pictures on the page', async () => {
    const urls = [{ width: 900, height: 600, url: 'https://media.mixbook.com/photo.png' }];
    fake.projects.set(11, makeProject({ photos: [{ id: 21, ...{ width: 900, height: 600 }, urls }], pages: [page(1, [photoItem(1, 21)])] }));
    await run('mixbook_show_pages', { project_id: 11, pages: [1] });
    expect(fake.to('/photo.png')).toHaveLength(1);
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
      ships_to: { zip: '62701', country: 'United States' },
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
  it('refuses a book too short to print, and a product that is not sold', async () => {
    fake.projects.set(11, makeProject({ pages: makeProject().pages.slice(0, 7) }));
    expect((await run('mixbook_add_to_cart', { project_id: 11 })).error).toMatch(/has 4 pages, and the .* takes 9 to 400/);
    fake.projects.set(11, makeProject({ intended_product: { ...CALENDAR, id: 5 } }));
    expect((await run('mixbook_add_to_cart', { project_id: 11 })).error).toMatch(/sells nothing with product_id 5/);
    expect(fake.to('sync_item')).toEqual([]);
  });

  // Seen live: Mixbook's cart took 1 and 7 cards, which its website does not offer.
  it('takes cards only in the quantities they are sold in, and other products of any page count', async () => {
    fake.projects.set(11, makeProject({ intended_product: { ...CALENDAR, id: 300 }, pages: [page(-1, [])] }));
    expect((await run('mixbook_add_to_cart', { project_id: 11, quantity: 7 })).error).toMatch(/does not sell 7 of the 7 x 5 in Flat Card[\s\S]*5, 10\./);
    expect(await confirmed('mixbook_add_to_cart', { project_id: 11, quantity: 10 })).toMatchObject({ items: [{ quantity: 10 }] });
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
