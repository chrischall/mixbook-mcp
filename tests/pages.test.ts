import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ELICIT_ACCEPT, callConfirmed, confirmPreview, parseToolResult, textOf, type TestHarness } from '@chrischall/mcp-utils/test';
import type { Page, Photo } from '../src/book.js';
import type { MixbookClient } from '../src/client.js';
import { readStyle, writeDoc } from '../src/text.js';
import { STICKERS, STYLE, json, layout, makeProject, page, photoItem, startTools, textItem, type FakeMixbook } from './_mixbook.js';

let h: TestHarness;
let client: MixbookClient;
let fake: FakeMixbook;
beforeEach(async () => {
  ({ h, client, fake } = await startTools());
  return () => h.close();
});

const PHOTOS: Photo[] = [
  { id: 21, width: 3000, height: 2000, name: 'a.jpg', perceptual_hash: 'ff00ff00ff00ff00', taken_at: '2026-06-01T10:00:00', location_latitude: '35.12345678', location_longitude: '-80.5' },
  { id: 22, width: 2000, height: 3000, name: 'b.jpg', perceptual_hash: 'ff00ff00ff00ff01', taken_at: '2026-06-09T10:00:00' },
  { id: 23, width: 3000, height: 2000, name: 'c.jpg', perceptual_hash: '00ff00ff00ff00ff', taken_at: '2026-07-01T12:00:00' },
  { id: 24, width: 3000, height: 2000, name: 'd.jpg', perceptual_hash: '0f0f0f0f0f0f0f0f', taken_at: '2026-07-01T12:00:08' },
  { id: 25, width: 3000, height: 2000, name: 'e.jpg', perceptual_hash: null, taken_at: null },
].map((p) => ({ ...p, urls: [{ width: 400, height: 400, url: `https://media.mixbook.com/${p.id}.png` }] }));
const withPages = (...pages: Page[]) => void fake.projects.set(11, makeProject({ photos: PHOTOS, pages }));
const saves = () => fake.calls.filter((c) => c.method === 'PUT');
const now = (position: number) => fake.projects.get(11)!.pages.find((p) => p.position === position)!.content_items;
const call = async (name: string, args: object = {}): Promise<any> => {
  const result = await h.callTool(`mixbook_${name}`, { project_id: 11, ...args });
  return result.isError ? { error: textOf(result) } : parseToolResult(result);
};
const confirmed = async (name: string, args: object = {}): Promise<any> => {
  const result = await callConfirmed(h, `mixbook_${name}`, { project_id: 11, ...args });
  return result.isError ? { error: textOf(result) } : parseToolResult(result);
};

describe('mixbook_arrange_pages', () => {
  const sticker = { id: 9, client_id: 's9', type: 'page_sticker_item', rel_x: 0, rel_y: 0, rel_width: 0.1, rel_height: 0.1, sticker: STICKERS[0]! };

  it('shows the pages first and saves them once approved, without a crop', async () => {
    withPages(page(1, [photoItem(1, 25), textItem(2, 'Old words'), sticker]), page(2, [photoItem(3, 23)]));
    const args = { pages: [{ page: 1, photo_ids: [21, 22], caption: 'June' }, { page: 'page 2', photo_ids: [23, 24], caption: '' }] };
    const asked = await h.callTool('mixbook_arrange_pages', { project_id: 11, ...args });
    expect(asked.content.filter((c) => c.type === 'image')).toHaveLength(1);
    expect(JSON.parse(textOf(asked)).preview.willSend.photos_taken_off).toEqual([25]);
    expect(saves()).toEqual([]);

    const result = await confirmed('arrange_pages', args);
    expect(result).toMatchObject({ project_id: '11', undo_version: 1, photos_taken_off: [25], contents: [{ page: 'page 1', texts: [{ text: 'June' }], photo_slots: [{ photo_id: 21 }, { photo_id: 22 }] }, { page: 'page 2', texts: [], photo_slots: [{ photo_id: 23 }, { photo_id: 24 }] }] });
    expect(now(1).map((i) => i.type)).toEqual(['page_sticker_item', 'page_photo_item', 'page_photo_item', 'page_text_item']);
    for (const slot of now(1).filter((i) => i.photo)) {
      expect(slot.image_width).toBeCloseTo(slot.rel_width);
      expect(slot.image_height).toBeCloseTo(slot.rel_height);
      expect(slot.rel_y - slot.rel_height / 2).toBeGreaterThan(-0.33); // below the caption
    }
  });

  it('only draws with preview, also more pages than fit in one picture', async () => {
    withPages(...Array.from({ length: 9 }, (_, i) => page(i + 1, [])));
    const result = await h.callTool('mixbook_arrange_pages', { project_id: 11, preview: true, pages: Array.from({ length: 9 }, (_, i) => ({ page: i + 1, photo_ids: [21] })) });
    expect(result.content.filter((c) => c.type === 'image')).toHaveLength(2);
    expect(parseToolResult<any>(result)).toMatchObject({ saved: false, photos_on_more_than_one_page: [21], pages: expect.arrayContaining([{ picture: 9, page: 'page 9', photo_ids: [21], caption: '' }]) });
    expect(saves()).toEqual([]);
  });

  it('leaves the pictures out where the client asks the user itself', async () => {
    const asking = await startTools(ELICIT_ACCEPT);
    asking.fake.projects.set(11, makeProject({ photos: PHOTOS, pages: [page(1, [])] }));
    const result = await asking.h.callTool('mixbook_arrange_pages', { project_id: 11, pages: [{ page: 1, photo_ids: [21] }] });
    expect(parseToolResult<any>(result)).toMatchObject({ undo_version: 1 });
    expect(asking.fake.calls.filter((c) => c.path === '/21.png')).toEqual([]);
    await asking.h.close();
  });

  it('keeps the words of the page when no caption is given, in their look', async () => {
    const low = textItem(3, 'second', { rel_y: 0.3 });
    withPages(page(1, [low, textItem(6, 'beside', { rel_x: 0.3, rel_y: -0.3 }), textItem(2, 'first', { rel_y: -0.3 }), textItem(4, '')]), page(2, []), page(-1, [textItem(5, 'Title')]));
    const { contents } = await confirmed('arrange_pages', { pages: [{ page: 1, photo_ids: [21] }, { page: 2, photo_ids: [22], caption: 'New' }, { page: 'front cover', photo_ids: [23] }] });
    expect(contents.map((p: any) => p.texts.map((t: any) => [t.text, t.font, t.size]))).toEqual([[['Title', 'Futura', 18]], [['first\nbeside\nsecond', 'Futura', 18]], [['New', 'Futura', 18]]]);
  });

  it('changes the color of words that would not show on the page', async () => {
    const styled = (id: number, color: string) => textItem(id, 'Words', { text_document: { doc: writeDoc('Words', { ...STYLE, color }), flow: [] } });
    const on = (position: number, color: string, background: object) => ({ ...page(position, [styled(position, color)]), background: { id: 1, client_id: 'b', ...background } }) as Page;
    const fill = (fill_color: number, fill_alpha = 1) => ({ background: null, style: { fill_color, fill_alpha } });
    withPages(on(1, '#ffffff', fill(0xffffff)), on(2, '#222222', fill(0x101030)), on(3, '#cc0000', fill(0xffffff)), on(4, '#ffffff', { background: { id: 70 } }), on(5, '#ffffff', fill(0, 0)), { ...page(6, [styled(6, '#eeeeee')]), background: null });
    await confirmed('arrange_pages', { pages: [1, 2, 3, 4, 5, 6].map((n) => ({ page: n, photo_ids: [21] })) });
    const colors = [1, 2, 3, 4, 5, 6].map((n) => readStyle(now(n).find((i) => i.type === 'page_text_item')!.text_document!.doc).color);
    expect(colors).toEqual(['#000000', '#ffffff', '#cc0000', '#ffffff', '#000000', '#000000']);
  });

  it('writes a caption in a plain look when the project has no words', async () => {
    withPages(page(1, []));
    expect((await confirmed('arrange_pages', { pages: [{ page: 1, photo_ids: [21], caption: ' Hi…\r\nthere ' }] })).contents[0].texts).toEqual([expect.objectContaining({ text: 'Hi...\nthere', size: 24 })]);
  });

  it('refuses what it cannot do, before saving', async () => {
    withPages(page(1, [photoItem(1, 21, { related_item_id: 2 })]), page(2, [photoItem(2, 21, { related_item_id: 1 })]), page(3, []), page(-3, []));
    const error = async (pages: object[]) => (await call('arrange_pages', { pages })).error;
    expect(await error([{ page: 3, photo_ids: [99] }])).toMatch(/no photo 99[\s\S]*mixbook_add_photos/);
    expect(await error([{ page: 1, photo_ids: [21] }])).toMatch(/half of a picture[\s\S]*page 2/);
    expect(await error([{ page: 3, photo_ids: [21] }, { page: 'page 3', photo_ids: [22] }])).toMatch(/page 3 is in the list twice/);
    expect(await error([{ page: 3, photo_ids: [21, 21] }])).toMatch(/same photo twice/);
    expect(await error([{ page: 'spine', photo_ids: [21] }])).toMatch(/spine/);
    expect(await confirmed('arrange_pages', { pages: [{ page: 1, photo_ids: [22] }, { page: 2, photo_ids: [21] }] })).toMatchObject({ undo_version: 1 });
  });
});

describe('mixbook_set_photos', () => {
  it('changes many slots in one save, each around its own point', async () => {
    withPages(page(1, [photoItem(1, 21), photoItem(2, null)]), page(2, [photoItem(3, 21)]));
    expect(await call('set_photos', { photos: [{ item_id: 1, photo_id: 22, focus_y: 0, zoom: 2 }, { item_id: 2, photo_id: 23 }] })).toEqual({
      project_id: '11', undo_version: 1, changed: [{ page: 'page 1', item_id: '1', photo_id: 22, previous_photo_id: 21 }, { page: 'page 1', item_id: '2', photo_id: 23, previous_photo_id: null }],
    });
    expect(saves()).toHaveLength(1);
    expect(now(1)[0]).toMatchObject({ photo: { id: 22 }, image_offset_y: 0, image_width: expect.closeTo(1.2) });
  });
  it('adds photos that are only on the account, and checks every slot first', async () => {
    withPages(page(1, [photoItem(1, null)]));
    fake.photos = [30];
    expect((await call('set_photos', { photos: [{ item_id: 1, photo_id: 30 }, { item_id: 7, photo_id: 30 }] })).error).toMatch(/no photo slot with item id 7/);
    expect((await call('set_photos', { photos: [{ item_id: 1, photo_id: 30 }, { item_id: 1, photo_id: 21 }] })).error).toMatch(/item 1 is in the list twice/);
    expect(fake.to('add_photos')).toEqual([]);
    expect(await call('set_photos', { photos: [{ item_id: 1, photo_id: 30 }] })).toMatchObject({ changed: [{ photo_id: 30 }] });
  });
  it('mixbook_set_photo takes the same point', async () => {
    withPages(page(1, [photoItem(1, 21)]));
    await call('set_photo', { item_id: 1, photo_id: 22, focus_y: 1 });
    const [slot] = now(1);
    expect(slot!.image_offset_y! + slot!.image_height!).toBeCloseTo(slot!.rel_height);
  });
});

describe('mixbook_undo', () => {
  it('puts back the pages as they were, and can be undone itself', async () => {
    withPages(page(1, [photoItem(1, 21), textItem(2, 'Words')]), page(2, [textItem(3, 'Other')]));
    await confirmed('arrange_pages', { pages: [{ page: 1, photo_ids: [22], caption: 'New' }] });
    expect(await call('get_project')).toMatchObject({ undo: [{ version_id: 1, before: 'mixbook_arrange_pages', pages: ['page 1'] }] });

    const preview = await confirmPreview(h, 'mixbook_undo', { project_id: 11 });
    expect(JSON.stringify(preview)).toContain('before mixbook_arrange_pages');
    expect(await confirmed('undo')).toMatchObject({ project_id: '11', undo_version: 2, contents: [{ page: 'page 1', texts: [{ text: 'Words' }], photo_slots: [{ photo_id: 21 }] }] });
    expect(saves().at(-1)!.body.project.pages[1]).toEqual({ id: 502, client_id: 'page-502' });

    expect(await confirmed('undo')).toMatchObject({ contents: [{ texts: [{ text: 'New' }], photo_slots: [{ photo_id: 22 }] }] });
    expect(await confirmed('undo', { version_id: 1 })).toMatchObject({ contents: [{ texts: [{ text: 'Words' }] }] });
  });

  it('puts back the theme, and a picture across two pages', async () => {
    withPages(page(1, [photoItem(1, 21, { related_item_id: 2, related_item_client_id: 'p2' })]), page(2, [photoItem(2, 21, { related_item_id: 1, related_item_client_id: 'p1' }), photoItem(3, 22, { related_item_id: 77 })]));
    fake.themed = [{ ...page(1, [photoItem(0, 21)]), id: null }, { ...page(2, [photoItem(0, 22)]), id: null }];
    expect(await confirmed('change_theme', { template_id: 302 })).toMatchObject({ undo_version: 1 });
    await confirmed('undo');
    const { template, pages } = saves().at(-1)!.body.project;
    expect(template).toEqual({ id: 300 });
    const [left, right, alone] = pages.flatMap((p: any) => p.content_items);
    expect([left.related_item_client_id, right.related_item_client_id]).toEqual([right.client_id, left.client_id]);
    expect([left.related_item_id, left.client_id === 'p1', alone.related_item_client_id]).toEqual([null, false, null]);
  });

  it('adds back a photo that left the project, and refuses when it is gone', async () => {
    withPages(page(1, [photoItem(1, 22)]));
    await call('set_photos', { photos: [{ item_id: 1, photo_id: 21 }] });
    const project = fake.projects.get(11)!;
    project.photos = PHOTOS.filter((p) => p.id !== 22);
    fake.photos = [];
    expect((await confirmed('undo')).error).toMatch(/photo 22 is not on this account[\s\S]*It was deleted/);
    fake.photos = [22];
    expect(await confirmed('undo')).toMatchObject({ contents: [{ photo_slots: [{ photo_id: 22 }] }] });
  });

  it('is offered by the other tools that rebuild pages', async () => {
    withPages(page(1, [textItem(1, 'Keep')]));
    fake.layouts = [layout('one', [[1, [photoItem(0, null)]]])];
    expect(await call('set_layout', { page: 1, layout_id: 'one' })).toMatchObject({ undo_version: 1 });
    expect(await confirmed('autofill')).toMatchObject({ undo_version: 2 });
  });

  it('takes off pages added since a change of the whole book, and can bring them back', async () => {
    withPages(page(-1, [textItem(1, 'Title')]), page(1, [photoItem(2, null)]));
    await confirmed('autofill');
    const positions = () => fake.projects.get(11)!.pages.map((p) => p.position).sort((a, b) => a - b);
    expect(positions()).toEqual([-1, 1, 21]);
    expect(JSON.stringify(await confirmPreview(h, 'mixbook_undo', { project_id: 11 }))).toContain('page 21');
    expect(await confirmed('undo')).toMatchObject({ undo_version: 2, pages_removed: ['page 21'] });
    expect(positions()).toEqual([-1, 1]);
    expect(await confirmed('undo')).not.toHaveProperty('pages_removed');
    expect(positions()).toEqual([-1, 1, 21]);
  });

  it('leaves pages alone that a change of some pages did not touch', async () => {
    withPages(page(1, [photoItem(1, 21)]), page(2, []));
    await call('set_photos', { photos: [{ item_id: 1, photo_id: 22 }] });
    await confirmed('undo');
    expect(fake.projects.get(11)!.pages.map((p) => p.position)).toEqual([1, 2]);
  });

  it('keeps the last ten, also for the next process', async () => {
    withPages(page(1, [photoItem(1, 21)]));
    const project = await client.project('11');
    for (let i = 0; i < 12; i++) client.versions.add(project, project.pages, 'x');
    const other = new (client.versions.constructor as new () => typeof client.versions)();
    expect(other.list(11).map((v) => v.id)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect((await call('undo', { version_id: 1 })).error).toMatch(/no version 1[\s\S]*3, 4/);
  });

  it('ignores a damaged file, and holds the pages in memory when it cannot write', async () => {
    const dir = join(process.env.HOME!, '.mixbook-mcp', 'undo');
    mkdirSync(join(dir, '11.json'), { recursive: true }); // a folder where the file should be
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await call('undo')).error).toMatch(/nothing to undo/);
    const project = await client.project('11');
    expect([client.versions.add(project, project.pages, 'x'), client.versions.add(project, project.pages, 'y')]).toEqual([1, 2]);
    expect(client.versions.list(11)).toHaveLength(2);
    expect(said).toHaveBeenCalled();
    writeFileSync(join(dir, '12.json'), '{"data":5}');
    expect(client.versions.list(12)).toEqual([]);
  });
});

describe('the photos of a project', () => {
  it('have their date, place and pages', async () => {
    withPages(page(1, [photoItem(1, 21)]), page(2, [photoItem(2, 21)]));
    const { photos } = await call('get_project');
    expect(photos.slice(0, 2)).toEqual([
      { photo_id: 21, name: 'a.jpg', taken: '2026-06-01T10:00:00', latitude: 35.1235, longitude: -80.5, pages: ['page 1', 'page 2'] },
      { photo_id: 22, name: 'b.jpg', taken: '2026-06-09T10:00:00' },
    ]);
  });

  it('are compared for copies and for shots of the same moment', async () => {
    withPages(page(1, [photoItem(1, 21, { related_item_id: 2 })]), page(2, [photoItem(2, 21, { related_item_id: 1 }), photoItem(3, 23)]), page(3, [photoItem(4, 23)]));
    const result = await h.callTool('mixbook_find_duplicates', { project_id: 11 });
    expect(result.content.filter((c) => c.type === 'image')).toHaveLength(1);
    expect(parseToolResult<any>(result)).toEqual({
      project_id: '11',
      groups: [
        { why: 'nearly the same picture', photos: [{ picture: 1, photo_id: 21, name: 'a.jpg', taken: '2026-06-01T10:00:00', latitude: 35.1235, longitude: -80.5, pages: ['page 1', 'page 2'] }, { picture: 2, photo_id: 22, name: 'b.jpg', taken: '2026-06-09T10:00:00' }] },
        { why: 'taken within 10 seconds', photos: [{ picture: 3, photo_id: 23, name: 'c.jpg', taken: '2026-07-01T12:00:00', pages: ['page 2', 'page 3'] }, { picture: 4, photo_id: 24, name: 'd.jpg', taken: '2026-07-01T12:00:08' }] },
      ],
      used_more_than_once: [{ photo_id: 23, pages: ['page 2', 'page 3'] }],
    });
    expect((await call('find_duplicates', { within_seconds: 0 })).groups).toHaveLength(1);
  });

  it('are listed when their pictures do not load, and after the first 24', async () => {
    fake.on('/21.png', () => new Response('', { status: 404 }));
    const many = Array.from({ length: 26 }, (_, i) => ({ ...PHOTOS[0]!, id: 21 + i, ...(i === 1 ? { urls: [] } : {}) }));
    fake.projects.set(11, makeProject({ photos: many }));
    const { groups } = await call('find_duplicates');
    expect(groups).toHaveLength(1);
    expect(groups[0].photos.map((p: any) => p.picture).slice(22)).toEqual([23, 24, undefined, undefined]);
  });

  it('says so when there are none', async () => {
    fake.projects.set(11, makeProject());
    const result = await h.callTool('mixbook_find_duplicates', { project_id: 11 });
    expect(parseToolResult(result)).toEqual({ project_id: '11', groups: [], used_more_than_once: [] });
    expect(result.content).toHaveLength(1);
  });
});

describe('mixbook_set_shipping_zip', () => {
  beforeEach(() => void (fake.cart = { project: 11, product: 67, quantity: 1, id: 77 }));
  it('sets where the tax is worked out for', async () => {
    expect(await parseToolResult(await h.callTool('mixbook_set_shipping_zip', { zip: '10001' }))).toMatchObject({ previous_zip: '62701', ships_to: { zip: '10001', country: 'United States' } });
    expect(fake.to('set_shipping_address')[0]!.query).toEqual({ postal_code: '10001', country: 'United States' });
  });
  it('reports a ZIP that Mixbook swapped for another', async () => {
    fake.on('set_shipping_address', () => ((fake.zip = '98101'), json({ data: {} })));
    expect(textOf(await h.callTool('mixbook_set_shipping_zip', { zip: '10001-1234' }))).toMatch(/did not take the ZIP 10001-1234[\s\S]*98101/);
    fake.on('set_shipping_address', () => ((fake.zip = null), json({ data: {} })));
    expect(textOf(await h.callTool('mixbook_set_shipping_zip', { zip: '10001' }))).toMatch(/has no ZIP/);
    fake.on('set_shipping_address', () => ((fake.zip = '10001'), json({ data: {} })));
    expect(parseToolResult(await h.callTool('mixbook_set_shipping_zip', { zip: '10001' }))).toMatchObject({ previous_zip: null });
  });
  it('needs something in the cart', async () => {
    fake.cart = null;
    expect(textOf(await h.callTool('mixbook_set_shipping_zip', { zip: '10001' }))).toMatch(/cart is empty/);
  });
});
