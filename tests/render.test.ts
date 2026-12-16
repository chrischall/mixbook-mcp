import { beforeEach, expect, it, vi } from 'vitest';
import type { Item, ItemStyle } from '../src/book.js';
import type { FontLibrary } from '../src/fonts.js';
import { toPng } from '../src/png.js';
import { bestCopy, drawPage } from '../src/render.js';
import { fitText } from '../src/text.js';
import { STYLE, makeProject, monthItem, page, photoItem, textItem } from './_mixbook.js';

const metrics = { ascent: 0.8, descent: 0.2, width: (t: string) => t.length / 2 };
let fonts: { metrics: ReturnType<typeof vi.fn>; outline: ReturnType<typeof vi.fn> };
let picture: ReturnType<typeof vi.fn>;
beforeEach(() => {
  // A word is drawn as its own letters, so that it can be found in the SVG.
  fonts = { metrics: vi.fn(async () => metrics), outline: vi.fn(async (_style, word: string) => ({ path: word === '?' ? '' : `[${word}]`, whole: word !== '?' })) };
  picture = vi.fn(async (url: string) => `data:${url}`);
});

const urls = [50, 300, 1000].map((width) => ({ width, height: width / 2, url: `u${width}` }));
const draw = (items: Item[], over: Parameters<typeof makeProject>[0] = {}, background: object | null = null) => {
  const project = makeProject({ photos: [{ id: 21, width: 1000, height: 500, urls }], ...over });
  return drawPage(project, { ...page(1, items), background: background as never }, { fonts: fonts as unknown as FontLibrary, picture: picture as never, pixels: 600 });
};
const photo = (over: Partial<Item> = {}, style: ItemStyle = {}) =>
  photoItem(1, 21, { image_width: 0.8, image_height: 0.4, image_offset_x: -0.1, image_offset_y: 0, style, ...over });

it('takes the smallest copy that is sharp enough, or else the largest', () => {
  expect(bestCopy({ id: 1, urls }, 100)).toBe('u300');
  expect(bestCopy({ id: 1, urls }, 5000)).toBe('u1000');
  expect(bestCopy({ id: 1, urls: [{ width: 9, height: 9, url: null }] }, 5)).toBeUndefined();
  expect(bestCopy({ id: 1 }, 5)).toBeUndefined();
});

it('gives the page the shape Mixbook prints', async () => {
  const shape = async (ratio: number) =>
    /viewBox="([^"]+)"/.exec((await draw([], { intended_product: { id: 1, width: 10, height: 8, effective_aspect_ratio: ratio } })).svg)![1];
  expect(await shape(1.25)).toBe('0 0 12500 10000');
  expect(await shape(0.8)).toBe('0 0 10000 12500');
});

it('places a photo by its center, with its crop, in a box as large as its slot', async () => {
  const { svg, missing } = await draw([photo({ rel_x: 0.05, rel_y: -0.05, rotation: 5, image_rotation: 90 })]);
  expect(svg).toContain('transform="translate(2500 2500) rotate(5)"');
  expect(svg).toContain('<image href="data:u1000" width="8000" height="4000" preserveAspectRatio="none" opacity="1" transform="translate(-1000 0) rotate(90)"/>');
  expect(svg).toContain('<path d="M0 0L6000 0L6000 4000L0 4000Z"/></clipPath>');
  expect(missing).toEqual([]);
});

it('mirrors a photo, and stays inside its box without a saved crop', async () => {
  const { svg } = await draw([photoItem(1, 21, { image_width: 0.6, image_height: 0.4, is_flipped: true, background_alpha: 0.5 })]);
  expect(svg).toContain('opacity="0.5" transform="translate(0 0) rotate(0) scale(-1 1) translate(-6000 0)"');
});

it('draws an empty slot gray', async () => {
  expect((await draw([photoItem(1, null)])).svg).toContain('<rect width="6000" height="4000" fill="#d9d9d9"/>');
});

it('puts stickers in their boxes, foil on top and the background underneath', async () => {
  const sticker = (id: number, is_foil?: boolean): Item => ({ id, client_id: 's', type: 'page_sticker_item', rel_x: 0, rel_y: 0, rel_width: 0.2, rel_height: 0.2, sticker: { id, ...(is_foil ? { is_foil } : {}), urls: [{ width: 9, height: 9, url: `s${id}` }] } });
  const blank = { ...sticker(4), sticker: null };
  const { svg } = await draw([sticker(2, true), sticker(3), blank], {}, { id: 1, client_id: 'b', rel_x: 0, rel_y: 0, rel_width: 1, rel_height: 1, background: { id: 5, urls: [{ width: 9, height: 9, url: 'back' }] }, style: { fill_alpha: 1, fill_color: 0x102030 } });
  expect([...svg.matchAll(/href="data:(\w+)"/g)].map((m) => m[1])).toEqual(['back', 's3', 's2']);
  expect(svg).toContain('fill="rgba(16,32,48,1)"');
});

it('names the pictures and fonts that did not load, and what it does not draw', async () => {
  picture.mockRejectedValue(new Error('404'));
  fonts.outline.mockRejectedValue(new Error('none'));
  const odd = { ...photoItem(3, null), type: 'page_map_item' };
  const { document } = fitText('hi', STYLE, metrics, { width: 1, height: 1 });
  const { missing } = await draw([photo(), textItem(2, '', { text_document: document }), odd]);
  expect(missing).toEqual(['a picture that could not be loaded', 'text in Futura', 'a map']);
});

it('draws text word by word where it was saved', async () => {
  const { document } = fitText('Hello you', STYLE, metrics, { width: 1, height: 1 });
  const { svg } = await draw([textItem(1, '', { text_document: document, rel_width: 1, rel_height: 1 }), textItem(2, '', { text_document: null })]);
  expect(svg).toContain('d="[Hello]"');
  const em = (18 / 576) * 10_000;
  expect(svg).toContain(`<path transform="translate(${document.flow[1]!.x * 10_000} ${document.flow[1]!.y * 10_000}) scale(${em})" fill="#000000" d="[you]"/>`);
});

it('says when a font lacks a character that is in a saved text', async () => {
  const { document } = fitText('Hello ?', STYLE, metrics, { width: 1, height: 1 });
  const { svg, missing } = await draw([textItem(1, '', { text_document: document })]);
  expect(svg.match(/d="\[/g)).toHaveLength(1);
  expect(missing).toEqual(['some characters in Futura']);
});

it('draws borders, rounded corners and other shapes', async () => {
  const bordered = await draw([photo({}, { border_thickness: 0.01, border_color: 0xff0000 })]);
  expect(bordered.svg).toContain('d="M0 0L5900 0L5900 3900L0 3900Z" fill="none" stroke="rgba(255,0,0,1)" stroke-width="110"');
  expect(bordered.svg).toContain('d="M0 0L5800 0L5800 3800L0 3800Z"/></clipPath>');
  const round = await draw([photo({ border_radius: 50 }, { border_thickness: 0.01 })]);
  expect(round.svg.match(/A\d/g)).toHaveLength(8);
  const heart = { id: 8, path_commands: [{ type: 1, data: [0.5, 0] }, { type: 3, data: [1, 0, 1, 1] }, { type: 2, data: [0, 1] }] };
  const shaped = await draw([photo({}, { shape: heart, border_thickness: 0.01 })]);
  expect(shaped.svg).toContain('translate(90 90)');
  expect(shaped.svg).toContain('d="M2910 0Q5820 0 5820 3820L0 3820Z"/></clipPath>');
});

it('casts a shadow only when one is set', async () => {
  const style = { drop_shadow_alpha: 0.5, drop_shadow_angle: 90, drop_shadow_distance: 0.02, drop_shadow_blur_x: 0.01, drop_shadow_blur_y: 0.01, drop_shadow_strength: 1 };
  expect((await draw([photo({}, style)])).svg).toMatch(/<feDropShadow dx="[\d.e-]+" dy="200" stdDeviation="50 50" flood-color="rgba\(0,0,0,1\)" flood-opacity="0.5"/);
  const large = { intended_product: { id: 1, width: 20, height: 16, effective_aspect_ratio: 1.25 } };
  expect((await draw([photo({}, style)], large)).svg).toContain('stdDeviation="25 25"');
  expect((await draw([photo({}, { drop_shadow_alpha: 1 })])).svg).not.toContain('feDropShadow');
  expect((await draw([photo({}, { drop_shadow_alpha: 1, drop_shadow_distance: 0.1 })])).svg).toContain('stdDeviation="0 0"');
});

it('changes the colors of a picture as the editor does', async () => {
  const effect = async (e: NonNullable<Item['effects']>[number]) => draw([photo({ effects: [e] })]);
  expect((await effect({})).svg).not.toContain('feColorMatrix');
  const gray = /values="([^"]+)"/.exec((await effect({ saturation: 0 })).svg)![1]!.split(' ').map(Number);
  expect(gray.slice(0, 5)).toEqual([0.3086, 0.6094, 0.082, 0, 0]);
  expect(gray.slice(5, 10)).toEqual(gray.slice(0, 5));
  const strong = /values="([^"]+)"/.exec((await effect({ contrast: 2, luminance: 1 })).svg)![1]!.split(' ').map(Number);
  expect(strong.slice(0, 5)).toEqual([2, 0, 0, -0.5, 0]);
  const saved = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
  expect((await effect({ color_matrix: ` ${saved.join(' ')} ` })).svg).toContain(`values="${saved.join(' ')}"`);
  /** What becomes of one color, from 0 to 1. */
  const of = async (e: NonNullable<Item['effects']>[number], rgb: number[]) => {
    const m = /values="([^"]+)"/.exec((await effect(e)).svg)![1]!.split(' ').map(Number);
    return [0, 1, 2].map((row) => Math.min(1, [...rgb, 1, 1].reduce((sum, v, i) => sum + v * m[row * 5 + i]!, 0)));
  };
  // White on a dark sticker, whatever the sticker's own colors are.
  expect(await of({ color: 'rgba(255, 255, 255, 0.3)' }, [0.8, 0.7, 0.2])).toEqual([1, 1, 1]);
  const [red, green] = await of({ color: 'rgba(255, 0, 0, 1)' }, [0.5, 0.5, 0.5]);
  expect([red! > 0.4, green]).toEqual([true, 0]);
  expect(await of({ color: 'odd' }, [1, 1, 1])).toEqual([0, 0, 0]);
  // The first two rows that the editor's own code gives for these, the second of which is its unnamed sepia.
  const rows = async (e: NonNullable<Item['effects']>[number]) => /values="([^"]+)"/.exec((await effect(e)).svg)![1]!.split(' ').slice(0, 10).map((n) => Math.round(Number(n) * 10_000) / 10_000);
  expect(await rows({ tint_percentage: 0.4, tint_color: 0x3366aa })).toEqual([0.7235, 0.1234, 0.1235, 0, 0, 0.2437, 0.8438, 0.2438, 0, 0]);
  expect(await rows({ saturation: 0, tint_percentage: 0.72 })).toEqual([0.4827, 0.5779, 0.4111, 0, 0, 0.4486, 0.537, 0.382, 0, 0]);
  expect((await effect({ color: 'rgba(1, 2, 3, 1)', tint_percentage: 0.5 })).missing).toEqual([]);
});

it('draws the month of a calendar, and the months before and after it', async () => {
  const month = monthItem(1, { month: 1 });
  const { svg, missing } = await draw([month]);
  expect(missing).toEqual([]);
  expect(svg).toContain('[Sunday]');
  // December 2026 and February 2027.
  expect(svg).toContain('[DECEMBER ‘26]');
  expect(svg).toContain('[FEBRUARY ‘27]');
  expect(svg.match(/\[31\]/g)).toHaveLength(2);
  // January 2027 begins on a Friday: the sixth column, and "1" ends a little before its right edge.
  const em = (10 / 576) * 10_000;
  expect(svg).toContain(`<path transform="translate(${6000 - 75 - em / 2} ${75 + 400 + (3 * em) / 4}) scale(${em})" fill="rgba(0,0,0,1)" d="[1]"/>`);
});

it('draws the photos and events of a month inside its grid, under the numbers', async () => {
  const day = { rel_width: 0.1, rel_height: 0.1, rel_y: 0.05 };
  const event = (id: number, date: string, rel_x: number) =>
    ({ ...textItem(id, 'x'), ...day, rel_x, type: 'page_event_text_item', date, style: { fill_color: 0xffffff, fill_alpha: 0.5 }, text_document: fitText(date.slice(8) === '17' ? 'Party' : 'Trip', STYLE, metrics, { width: 1, height: 1 }).document }) as Item;
  const { svg, missing } = await draw([
    monthItem(1, { rel_x: 0.1 }), photo({ ...day, type: 'page_month_photo_item', rel_x: 0.1, start_date: '2027-03-17' }), event(3, '2027-03-17', 0.1), event(4, '2027-03-18', 0.2), textItem(5, 'x'),
  ]);
  expect(missing).toEqual([]);
  const at = (what: string) => svg.indexOf(what);
  expect([at('opacity="0.6"'), at('<image'), at('[Party]'), at('[Trip]'), at('[17]')]).toEqual([at('opacity="0.6"'), at('<image'), at('[Party]'), at('[Trip]'), at('[17]')].sort((a, b) => a - b));
  // The fourth column of the grid, counted from the grid's own corner.
  expect(svg).toContain('translate(3000 3200)');
  // The white behind an event is there only to set it off from a photo.
  expect(svg.match(/fill="rgba\(255,255,255,0\.5\)"/g)).toHaveLength(1);
});

it('makes a PNG as large as asked', async () => {
  const size = async (w: number, h: number) => {
    const png = Buffer.from(await toPng(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="5" height="5"/></svg>`, 40));
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
  };
  expect(await size(200, 100)).toEqual([40, 20]);
  expect(await size(100, 200)).toEqual([20, 40]);
});
