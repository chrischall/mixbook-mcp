import { beforeEach, describe, expect, it } from 'vitest';
import { callConfirmed, confirmPreview, parseToolResult, textOf, type TestHarness } from '@chrischall/mcp-utils/test';
import type { Page } from '../src/book.js';
import type { MixbookClient } from '../src/client.js';
import { readStyle, readText, writeDoc } from '../src/text.js';
import { STYLE, json, layout, makeProject, monthItem, page, photoItem, startTools, textItem, type FakeMixbook } from './_mixbook.js';

let h: TestHarness;
let client: MixbookClient;
let fake: FakeMixbook;
beforeEach(async () => {
  ({ h, client, fake } = await startTools());
  return () => h.close();
});

const run = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const result = await h.callTool(`mixbook_${name}`, { project_id: 11, ...args });
  return result.isError ? { error: textOf(result) } : parseToolResult(result);
};
const pictures = async (name: string, args: Record<string, unknown>) => (await h.callTool(`mixbook_${name}`, { project_id: 11, ...args })).content.filter((c) => c.type === 'image').length;
const saves = () => fake.calls.filter((c) => c.method === 'PUT');
const at = (position: number): Page => fake.projects.get(11)!.pages.find((p) => p.position === position)!;
const savedPage = (position: number) => saves().at(-1)!.body.project.pages.find((p: any) => p.position === position);
const words = (p: Page) => p.content_items.flatMap((i) => (i.text_document ? [readText(i.text_document.doc)] : []));
const withPages = (pages: Page[], over = {}) => fake.projects.set(11, makeProject({ photos: [{ id: 21, width: 2400, height: 1600 }, { id: 22, width: 1000, height: 2000 }], pages, ...over }));
const wide = { rel_width: 0.8, rel_height: 0.4 };
const tall = { rel_width: 0.3, rel_height: 0.8 };
const box = (id: number, over = {}) => ({ id, client_id: `c${id}`, type: 'page_container_item', rel_x: 0, rel_y: 0, rel_width: 0.5, rel_height: 0.5, ...over });
const sticker = (id: number) => ({ id, client_id: `s${id}`, type: 'page_sticker_item', rel_x: 0.1, rel_y: -0.2, rel_width: 0.4, rel_height: 0.2, rotation: 15, sticker: { id: 81, width: 200, height: 100 } });
const logo = (id: number) => ({ id, client_id: `l${id}`, type: 'page_logo_item', rel_x: 0, rel_y: 0, rel_width: 0.1, rel_height: 0.1, logo: { id: 6 } });

describe('mixbook_set_layout', () => {
  it('moves the photos to the slots that suit them and the words to the text boxes, and keeps the stickers', async () => {
    withPages([page(1, [photoItem(1, 21), photoItem(2, 22), textItem(3, 'Small'), sticker(4), box(5), logo(6)])]);
    fake.layouts = [layout('two', [[1, [photoItem(0, 99, tall), photoItem(0, null, wide), textItem(0, ''), box(0), logo(0)]]])];
    const result = await run('set_layout', { page: 1, layout_id: 'two' });
    const items = at(1).content_items;
    expect(items.filter((i) => i.type === 'page_photo_item').map((i) => [i.photo!.id, i.rel_width])).toEqual([[22, 0.3], [21, 0.8]]);
    expect(words(at(1))).toEqual(['Small']);
    expect(items.map((i) => i.type).sort()).toEqual(['page_container_item', 'page_logo_item', 'page_photo_item', 'page_photo_item', 'page_sticker_item', 'page_text_item']);
    expect(items.find((i) => i.type === 'page_sticker_item')!.id).toBe(4);
    expect(result.contents).toHaveLength(1);
    expect(result.contents[0].stickers).toEqual([{ item_id: 4, sticker_id: '81-200x100' }]);
    expect(result.words_of_the_sample).toBeUndefined();
  });

  it('names the sample words that stay, and leaves the slots empty when there are no photos', async () => {
    withPages([page(1, [])]);
    fake.layouts = [layout('sample', [[1, [photoItem(0, 99), textItem(0, 'THE HARPERS'), textItem(0, '', { text_document: undefined })]]])];
    const result = await run('set_layout', { page: 1, layout_id: 'sample' });
    expect(result.words_of_the_sample).toEqual(['THE HARPERS']);
    expect(at(1).content_items.find((i) => i.type === 'page_photo_item')!.photo).toBeNull();
  });

  it('writes the larger of the texts in the larger box, in the look of the sample', async () => {
    const styled = (id: number, text: string, size: number) => {
      const item = textItem(id, text);
      item.text_document!.doc = writeDoc(text, { ...STYLE, size, color: id ? '#000000' : '#ff0000' });
      return item;
    };
    withPages([page(1, [styled(1, 'by us', 10), styled(2, 'Title', 30)])]);
    fake.layouts = [layout('cover', [[1, [styled(0, 'NAMES', 12), styled(0, 'SAMPLE', 24)]]])];
    expect((await run('set_layout', { page: 1, layout_id: 'cover' })).words_of_the_sample).toBeUndefined();
    expect(at(1).content_items.map((i) => [readText(i.text_document!.doc), readStyle(i.text_document!.doc)])).toMatchObject([['by us', { size: 12, color: '#ff0000' }], ['Title', { size: 24, color: '#ff0000' }]]);
  });

  it('leaves words that find no place, and the ones that Mixbook fills in, where they were', async () => {
    const month = textItem(3, 'x');
    month.text_document!.doc = '<p><span variable="month">March</span></p>';
    withPages([page(1, [textItem(1, 'x'.repeat(300), { rel_height: 1 }), textItem(2, 'No box'), month])]);
    fake.layouts = [layout('one', [[1, [textItem(0, '', { rel_width: 0.1 })]]])];
    await run('set_layout', { page: 1, layout_id: 'one' });
    expect(at(1).content_items.map((i) => i.id).filter((id) => id! < 10)).toEqual([1, 2, 3]);
  });

  it('moves words that have no box off a photo, and names the ones that cannot go', async () => {
    const small = { rel_width: 0.3, rel_height: 0.1 };
    const photo = photoItem(0, null, { rel_x: 0, rel_y: -0.2, rel_width: 1, rel_height: 0.6 });
    fake.layouts = [layout('top', [[1, [photo]]])];
    withPages([page(1, [textItem(1, 'Move me', { ...small, rel_y: 0 }), textItem(2, 'Me too', { ...small, rel_y: 0.05 }), textItem(3, 'Tilted', { ...small, rotation: 45 }), textItem(4, 'Too wide', { rel_width: 0.99, rel_height: 0.1 }), textItem(5, 'Below', { ...small, rel_y: 0.4 })])]);
    expect((await run('set_layout', { page: 1, layout_id: 'top' })).words_on_photos).toEqual(['Tilted', 'Too wide']);
    const place = (text: string) => at(1).content_items.find((i) => i.text_document && readText(i.text_document.doc) === text)!;
    const [one, two] = [place('Move me'), place('Me too')];
    for (const moved of [one, two]) expect(moved.rel_y).toBeGreaterThanOrEqual(0.15);
    expect(Math.abs(one.rel_x - two.rel_x) >= 0.3 || Math.abs(one.rel_y - two.rel_y) >= 0.1).toBe(true);
    expect(place('Below')).toMatchObject({ id: 5, rel_y: 0.4 });
    // Words that were made for a photo may be white.
    withPages([page(1, [photoItem(1, 21), textItem(2, 'On it', small)])]);
    expect((await run('set_layout', { page: 1, layout_id: 'top' })).words_on_photos).toEqual(['On it']);
  });

  it('gives the page the background of the layout', async () => {
    withPages([page(1, []), page(2, [])]);
    const picture = { id: null, client_id: 'x', background_alpha: 0.5, is_flipped: true, background: { id: 72, width: 600, height: 300 } };
    const colored = (over: object) => ({ ...layout('x', [[1, []]]).pages[0]!, background: { id: null, client_id: 'x', background: null, ...over } });
    fake.layouts = [{ ...layout('pic', []), pages: [colored(picture)] }, { ...layout('color', []), pages: [colored({ style: { fill_color: 0xff0000 } })] }, { ...layout('white', []), pages: [colored({})] }];
    await run('set_layout', { page: 1, layout_id: 'pic' });
    expect(savedPage(1).background).toMatchObject({ id: 901, client_id: 'b1', background: { id: 72 }, background_alpha: 0.5, is_flipped: true, rel_width: 1 });
    expect(saves().at(-1)!.body.project.backgrounds).toContainEqual({ id: 72 });
    await run('set_layout', { page: 1, layout_id: 'color' });
    expect(savedPage(1).background).toMatchObject({ background: null, style: { fill_color: 0xff0000, fill_alpha: 1 } });
    await run('set_layout', { page: 1, layout_id: 'white' });
    expect(savedPage(1).background.style.fill_color).toBe(0xffffff);
  });

  it('changes two facing pages together, with a picture across them', async () => {
    withPages([page(1, []), page(2, [photoItem(1, 21)]), page(3, [])]);
    const half = (id: string, other: string) => photoItem(0, null, { client_id: id, related_item_client_id: other, related_item_id: 5 });
    fake.layouts = [layout('span', [[2, [half('a', 'b')]], [3, [half('b', 'a')]]])];
    await run('set_layout', { page: 3, both_pages: true, layout_id: 'span' });
    const [left, right] = [2, 3].map((p) => savedPage(p).content_items[0]);
    expect([left.photo, right.photo]).toEqual([{ id: 21 }, { id: 21 }]);
    expect([left.related_item_client_id, right.related_item_client_id]).toEqual([right.client_id, left.client_id]);
    expect(left.client_id).not.toBe('a');
    expect(left.related_item_id).toBeNull();
  });

  it('stretches the slots, but not the texts, of a layout for another shape', async () => {
    withPages([page(1, [])], { intended_product: { id: 67, width: 11, height: 5.5, effective_aspect_ratio: 2 } });
    fake.layouts = [layout('square', [[1, [photoItem(0, null, { rel_x: 0.1 }), textItem(0, 'Hi', { rel_x: 0.1 })]]])];
    await run('set_layout', { page: 1, layout_id: 'square' });
    expect(at(1).content_items.map((i) => [i.rel_x, i.rel_width])).toEqual([[0.2, 1.2], [0.2, 0.5]]);
  });

  it('refuses what would lose a photo, and pages without a layout', async () => {
    withPages([page(1, [photoItem(1, 21), photoItem(2, 22)]), page(2, [photoItem(3, 21, { related_item_id: 4 })]), page(3, [photoItem(4, 21, { related_item_id: 3 })]), page(-3, []), page(-3272, [monthItem(9)])]);
    fake.layouts = [layout('one', [[1, [photoItem(0, null)]]])];
    expect((await run('set_layout', { page: 1, layout_id: 'one' })).error).toMatch(/1 photo slots, and there are 2 photos/);
    expect((await run('set_layout', { page: 2, layout_id: 'one' })).error).toMatch(/half of a picture[\s\S]*both_pages/);
    expect((await run('set_layout', { page: 1, layout_id: 'gone' })).error).toMatch(/no layout gone fits page 1/);
    expect((await run('set_layout', { page: 1, both_pages: true, layout_id: 'one' })).error).toMatch(/no page beside it/);
    expect((await run('set_layout', { page: 'spine', layout_id: 'one' })).error).toMatch(/no layouts for the spine[\s\S]*Use a cover/);
    expect((await run('set_layout', { page: 'March 2027 days', layout_id: 'one' })).error).toMatch(/Use the picture page/);
    expect(saves()).toEqual([]);
  });
});

describe('mixbook_search_layouts', () => {
  it('shows the ones with as many slots as photos, those with room for the words first', async () => {
    withPages([page(1, [photoItem(1, 21), textItem(2, 'Hello')])]);
    fake.layouts = [
      layout('plain', [[1, [photoItem(0, null)]]]), layout('worded', [[1, [photoItem(0, null), textItem(0, '')]]]), layout('three', [[1, [photoItem(0, null), photoItem(0, null), photoItem(0, null)]]]),
      layout('cover', [[-1, [photoItem(0, null)]]], { is_thematic: true }),
    ];
    expect(await run('search_layouts', { page: 1 })).toEqual({
      project_id: '11', page: 'page 1', matches: 2, layouts: [{ picture: 1, layout_id: 'worded', photo_slots: 1, texts: 1 }, { picture: 2, layout_id: 'plain', photo_slots: 1, texts: 0, words_on_photos: ['Hello'] }],
    });
    expect(await pictures('search_layouts', { page: 1 })).toBe(1);
    expect((await run('search_layouts', { page: 1, with_text: false })).layouts.map((l: any) => l.layout_id)).toEqual(['plain']);
    expect((await run('search_layouts', { page: 1, offset: 1 })).layouts).toHaveLength(1);
    expect(await run('search_layouts', { page: 1, photos: 2 })).toMatchObject({ layouts: [], other_numbers_of_photos: [1, 3] });
    expect(await pictures('search_layouts', { page: 1, photos: 2 })).toBe(0);
    expect((await run('search_layouts', { page: 1, photos: 0 })).error).toMatch(/1 photos on this page/);
    expect(fake.to('/api/layouts')).toHaveLength(1);
    expect(saves()).toEqual([]);
  });

  it('shows two facing pages side by side', async () => {
    withPages([page(1, []), page(2, [photoItem(1, 21)]), page(3, [])]);
    fake.layouts = [layout('pair', [[2, [photoItem(0, null)]], [3, []]], { is_thematic: true })];
    expect(await run('search_layouts', { page: 2, both_pages: true })).toMatchObject({ page: 'page 2 and page 3', layouts: [{ layout_id: 'pair' }] });
    expect(await pictures('search_layouts', { page: 2, both_pages: true })).toBe(1);
    expect((await run('search_layouts', { page: 2, both_pages: true, photos: 0 })).error).toMatch(/on these pages/);
  });

  it('has the cover designs of other themes for a front cover, and forgets the list of another product', async () => {
    withPages([page(-1, []), page(-2, [])]);
    fake.coverLayouts = [layout('covers', [[-1, [photoItem(0, null)]], [-2, []]], { is_thematic: true })];
    fake.layouts = [layout('front', [[-1, [photoItem(0, null)]]], { is_thematic: true }), layout('inside', [[4, [photoItem(0, null)]]], { is_thematic: true })];
    expect((await run('search_layouts', { page: 'front cover' })).layouts.map((l: any) => l.layout_id)).toEqual(['covers', 'front']);
    expect((await run('search_layouts', { page: 'back cover' })).layouts).toEqual([]);
    fake.projects.set(13, makeProject({ id: 13, template: { id: 301 } }));
    await run('search_layouts', { project_id: 13, page: 1 });
    await run('search_layouts', { page: 'back cover' });
    expect(fake.to('/api/layouts').filter((c) => c.path === '/api/layouts')).toHaveLength(3);
  });
});

describe('stickers and backgrounds', () => {
  it('finds art by a word, or by the theme of the project', async () => {
    expect(await run('search_art', { kind: 'sticker', query: 'beach', limit: 2 })).toEqual({ stickers: [{ picture: 1, sticker_id: '81-200x100' }], matches: 3 });
    expect(await run('search_art', { kind: 'background', query: 'sand' })).toMatchObject({ matches: 2, backgrounds: [{ background_id: '71-300x300' }, {}] });
    expect(await run('search_art', { kind: 'background', offset: 1 })).toEqual({ backgrounds: [{ picture: 1, background_id: '72-600x300' }], matches: 2 });
    expect(fake.to('/backgrounds/recommended')[0]!.query.theme_id).toBe('300');
    withPages([page(1, [])], { template: { id: 300, theme: { id: 44 } } });
    fake.on('s83.png', () => new Response('', { status: 404 }));
    expect(await pictures('search_art', { kind: 'sticker' })).toBe(1);
    expect(fake.to('/stickers/recommended')[0]!.query.theme_id).toBe('44');
    expect(await pictures('search_art', { kind: 'sticker', offset: 9 })).toBe(0);
  });

  it('puts a sticker on a page in its own shape, and takes it off again', async () => {
    const added = await run('add_sticker', { page: 1, sticker_id: '81-200x100', x: 0.25, y: 0.75, width: 0.4, rotation: 10 });
    expect(savedPage(1).content_items.at(-1)).toMatchObject({ type: 'page_sticker_item', sticker: { id: 81 }, rel_x: -0.25, rel_y: 0.25, rel_width: 0.4, rel_height: 0.2, rotation: 10 });
    expect(saves().at(-1)!.body.project.stickers).toContainEqual({ id: 81 });
    expect((await run('get_project')).contents.find((p: any) => p.page === 'page 1').stickers).toEqual([{ item_id: added.item_id, sticker_id: '81-200x100' }]);
    expect(await run('remove_sticker', { item_id: added.item_id })).toEqual({ project_id: '11', removed: { page: 'page 1', sticker_id: '81-200x100', x: 0.25, y: 0.75, width: 0.4, rotation: 10 } });
    expect(at(1).content_items.map((i) => i.id)).toEqual([104]);
    withPages([page(1, [{ ...sticker(4), rotation: undefined }])]);
    expect((await run('remove_sticker', { item_id: 4 })).removed).toMatchObject({ x: 0.6, y: 0.3, rotation: 0 });
    expect((await run('remove_sticker', { item_id: 104 })).error).toMatch(/no sticker with item id 104/);
  });

  it('gives pages a picture or a color, the spine with the front cover, and says what they had', async () => {
    const result = await run('set_background', { pages: ['front cover', 2], background_id: '72-600x300', opacity: 0.5 });
    expect(result.changed.map((c: any) => c.page)).toEqual(['front cover', 'page 2', 'spine']);
    expect([-1, 2, -3].map((p) => savedPage(p).background.is_flipped)).toEqual([false, true, true]);
    expect(savedPage(2).background).toMatchObject({ id: 902, background: { id: 72 }, background_alpha: 0.5, image_width: 2, image_height: 1 });
    expect((await run('set_background', { pages: [2], color: '#f5D0a0' })).changed).toEqual([{ page: 'page 2', previous: { background_id: '72-600x300', opacity: 0.5 } }]);
    expect((await run('set_background', { pages: [2], background_id: '71-300x300' })).changed[0].previous).toEqual({ color: '#f5d0a0' });
    expect((await run('set_background', { pages: [2], color: '#ffffff' })).changed[0].previous).toEqual({ background_id: '71-300x300' });
    expect((await run('set_background', { pages: [2] })).error).toMatch(/either background_id or color/);
  });

  it('makes a background for a page that has none', async () => {
    withPages([{ ...page(1, []), background: null }]);
    expect((await run('set_background', { pages: [1], color: '#000000' })).changed[0].previous).toEqual({ color: '#ffffff' });
    expect(savedPage(1).background.rel_width).toBeCloseTo(1.07125);
    expect(savedPage(1).background.client_id).not.toBe('');
  });
});

describe('another theme', () => {
  const change = async (args: object) => parseToolResult<any>(await callConfirmed(h, 'mixbook_change_theme', { project_id: 11, ...args }));
  const themed = (...items: Parameters<typeof page>[1]) => [{ ...page(-1, items), id: null }, { ...page(1, []), id: null }];

  it('replaces the pages after a confirmation, and says which words changed', async () => {
    withPages([page(-1, [textItem(1, 'Our year'), photoItem(2, 21)]), page(1, [textItem(3, 'a'), textItem(4, 'b', { rel_x: 0.2 })])]);
    fake.themed = [{ ...page(-1, [textItem(0, 'OUR YEAR'), photoItem(0, 21)]), id: null }, { ...page(1, [textItem(0, 'b'), textItem(0, 'a', { rel_y: 0.2 })]), id: null }];
    await confirmPreview(h, 'mixbook_change_theme', { project_id: 11, template_id: 302 });
    expect(saves()).toEqual([]);
    expect(await change({ template_id: 302 })).toMatchObject({ project_id: '11', pages: 1, photos_placed: 1, texts_changed: [{ page: 'front cover', before: ['Our year'], now: ['OUR YEAR'] }] });
    expect(saves()[0]!.body.project.template).toEqual({ id: 302 });
    expect(saves()[0]!.body.project.pages.map((p: any) => p.id)).toEqual([499, 501]);
    expect(fake.to('generate_change_theme_preview')[0]!.body).toEqual({ project_id: 11, template_id: 302, scope: 'full' });
  });

  it('reports words that went or came', async () => {
    withPages([page(1, [textItem(3, 'joy')])]);
    fake.themed = themed(textItem(0, '2026'));
    expect((await change({ template_id: 302 })).texts_changed).toEqual([{ page: 'front cover', before: [], now: ['2026'] }, { page: 'page 1', before: ['joy'], now: [] }]);
  });

  it('refuses to lose a photo, a theme for something else, and anything but a book', async () => {
    withPages([page(1, [photoItem(1, 21)])]);
    fake.themed = themed();
    expect(textOf(await callConfirmed(h, 'mixbook_change_theme', { project_id: 11, template_id: 302 }))).toMatch(/no place for 1 of the photos/);
    expect((await run('change_theme', { template_id: 301 })).error).toMatch(/no theme with template_id 301/);
    expect((await run('change_theme', { template_id: 5 })).error).toMatch(/no theme with template_id 5/);
    withPages([page(-1, [])]);
    expect((await run('change_theme', { template_id: 302 })).error).toMatch(/only a photo book[\s\S]*mixbook_create_project/);
    fake.on('generate_change_theme_preview', () => json({ data: {} }));
    await expect(client.inTheme(11, 302)).rejects.toThrow(/could not put this book/);
    expect(saves()).toEqual([]);
  });

  it('shows the pages in it without saving', async () => {
    fake.themed = themed(textItem(0, 'X'));
    expect(await run('show_pages', { template_id: 302, pages: ['front cover'] })).toMatchObject({ pages: [{ page: 'front cover' }] });
    expect(saves()).toEqual([]);
  });
});
