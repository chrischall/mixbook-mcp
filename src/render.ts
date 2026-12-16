// Drawing a page of a project.
//
// Mixbook only draws the front cover as a picture. Its editor draws every other page in the browser, as SVG, from the
// project's content. This follows the same rules (editor revision 46defa5b), so that a page can be looked at.
import { DAY_EVENT, WEEKDAYS_HEIGHT, daysOf, onDay } from './calendar.js';
import type { Asset, Item, ItemStyle, Page, PathCommand, Project } from './book.js';
import type { FontLibrary } from './fonts.js';
import { POINTS_PER_UNIT, styledWords, type TextStyle } from './text.js';

/** SVG units to one page unit, which is the page's shorter side. The editor uses the same. */
const UNIT = 10_000;
/** The editor keeps 3 points clear at the top and left of a text box. */
const TEXT_PADDING = (3 / POINTS_PER_UNIT) * UNIT;
const HEART = 8;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const RECTANGLE: PathCommand[] = [[0, 0], [1, 0], [1, 1], [0, 1]].map((data, i) => ({ type: i === 0 ? 1 : 2, data }));
const NOT_DRAWN: Record<string, string> = {
  page_logo_item: 'the Mixbook logo',
  page_address_item: 'the address',
  page_map_item: 'a map',
};

export interface Drawing {
  svg: string;
  /** What is on the page but not in the picture. */
  missing: string[];
}

interface Context {
  fonts: FontLibrary;
  /** The picture at this address as a data: address. */
  picture(url: string): Promise<string>;
  /** Width of the finished picture, in pixels to the page unit. */
  pixels: number;
}

const color = (rgb = 0, alpha = 1): string => `rgba(${channels(rgb).join(',')},${alpha})`;
const rect = (w: number, h: number, fill: string): string => `<rect width="${w}" height="${h}" fill="${fill}"/>`;

function shapePath(commands: PathCommand[], w: number, h: number): string {
  const letters: Record<number, string> = { 1: 'M', 2: 'L', 3: 'Q' };
  return `${commands.map(({ type, data }) => letters[type]! + data.map((n, i) => n * (i % 2 ? h : w)).join(' ')).join('')}Z`;
}

function roundedPath(w: number, h: number, percent: number): string {
  const r = (Math.min(w, h) / 2) * (percent / 100);
  const arc = (x: number, y: number) => `A${r} ${r} 0 0 1 ${x} ${y}`;
  return `M0 ${r}${arc(r, 0)}L${w - r} 0${arc(w, r)}L${w} ${h - r}${arc(w - r, h)}L${r} ${h}${arc(0, h - r)}Z`;
}

const isText = (item: Item): boolean => item.type === 'page_text_item' || item.type === DAY_EVENT;

/** The smallest copy of a picture that is sharp enough. */
export function bestCopy(asset: Asset, pixels: number): string | undefined {
  const copies = [...(asset.urls ?? [])].filter((c) => c.url).sort((a, b) => a.width - b.width);
  return (copies.find((c) => Math.min(c.width, c.height) >= pixels) ?? copies.at(-1))?.url ?? undefined;
}

type Matrix = number[][];
const times = (a: Matrix, b: Matrix): Matrix => a.map((row) => b[0]!.map((_, j) => row.reduce((sum, v, k) => sum + v * b[k]![j]!, 0)));
const scaled = (r: number, offset = 0): Matrix => [[r, 0, 0, offset], [0, r, 0, offset], [0, 0, r, offset], [0, 0, 0, 1]];

const RGB_TO_YIQ: Matrix = [[0.3086, 0.5957, 0.2115, 0], [0.6094, -0.2745, -0.5226, 0], [0.082, -0.3213, 0.3111, 0], [0, 0, 0, 1]];
const YIQ_TO_RGB: Matrix = [[1, 1, 1, 0], [0.9178, -0.3106, -1.1455, 0], [0.6841, -0.5843, 1.7677, 0], [0, 0, 0, 1]];
const SEPIA: Matrix = [[0.34, 0.67, 0.12, 0], [0.25, 0.67, 0.13, 0], [0.17, 0.33, 0.11, 0], [0, 0, 0, 1]];
/** The brown that Mixbook tints with unless another color is saved. */
const BROWN = 11303219;
const channels = (rgb: number): number[] => [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];

/** A tint by the editor's own numbers. On a gray photo it shows no color, in Mixbook's pictures either. */
function tinted(rgb: number, amount: number): Matrix {
  const [r, g, b] = channels(rgb).map((c) => c / 255) as [number, number, number];
  const [, i, q] = times(RGB_TO_YIQ, [[r], [g], [b], [b]]).map(([v]) => v! * amount) as [number, number, number];
  return [RGB_TO_YIQ, [[1, 0, 0, 0], [0, 1 - amount, 0, 0], [0, 0, 1 - amount, 0], [0, i, q, 1]], YIQ_TO_RGB].reduce(times);
}

/** A sticker all in one color. The less opaque the saved color is, the lighter the editor makes it. */
function recolored(saved: string | number): Matrix {
  const [r, g, b, alpha] = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(String(saved))?.slice(1).map(Number) ?? [0, 0, 0, 1];
  return [...[r, g, b].map((c) => Array<number>(4).fill(c! / 255 / Math.max(alpha!, 0.01) / 5)), [0, 0, 0, 1]];
}

/** The color changes of a picture, as an SVG color matrix. Undefined when there are none. */
function colorMatrix(effect: NonNullable<Item['effects']>[number]): string | undefined {
  const { color_matrix, saturation = 1, luminance = 1, contrast = 1, color: one, tint_color: tint = BROWN, tint_percentage: amount = 0 } = effect;
  const saved = color_matrix?.trim().split(/\s+/).map(Number);
  const plain = saturation === 1 && luminance === 1 && contrast === 1;
  if (saved?.length !== 20 && plain && !one && !amount) return undefined;
  const [r, g, b] = [0.3086, 0.6094, 0.082].map((n) => n * (1 - saturation)) as [number, number, number];
  // The editor knows its sepia by these numbers when it is saved without a name.
  const sepia = saturation === 0 && luminance === 1 && contrast === 1 && tint === BROWN && amount === 0.72;
  const base = saved?.length === 20 ? [0, 5, 10, 15].map((i) => saved.slice(i, i + 4)) : sepia ? SEPIA : scaled(1);
  const matrix = [
    [[r + saturation, g, b, 0], [r, g + saturation, b, 0], [r, g, b + saturation, 0], [0, 0, 0, 1]],
    ...(amount ? [tinted(tint, amount)] : []),
    scaled(luminance),
    scaled(contrast, (1 - contrast) / 2),
    ...(one ? [recolored(one)] : []),
  ].reduce(times, base);
  return matrix.map((row) => [...row, 0].join(' ')).join(' ');
}

const gridStyle = (saved: unknown): TextStyle => {
  const { font, bold, italicize, size, color: rgb } = saved as { font: string; bold: boolean; italicize: boolean; size: number; color: number };
  return { family: font, weight: bold ? 700 : 400, italic: italicize, size, color: color(rgb), lineHeight: 1, align: 'left' };
};

/** Draw one page, as it would print. */
export async function drawPage(project: Project, page: Page, { fonts, picture, pixels }: Context): Promise<Drawing> {
  const { width, height, effective_aspect_ratio: ratio } = project.intended_product;
  // Not width / height: a page is trimmed, and the edge of a canvas is wrapped around its frame.
  const [pageW, pageH] = [Math.max(ratio, 1) * UNIT, Math.max(1 / ratio, 1) * UNIT];
  const missing = new Set<string>();
  let ids = 0;

  async function image(asset: Asset, item: Item, w: number, h: number): Promise<string> {
    // A sticker has no crop of its own: it fills its box.
    const own = item.image_width != null && item.image_height != null;
    const [iw, ih] = own ? [item.image_width! * UNIT, item.image_height! * UNIT] : [w, h];
    const [ix, iy] = own ? [(item.image_offset_x ?? 0) * UNIT, (item.image_offset_y ?? 0) * UNIT] : [0, 0];
    const url = bestCopy(asset, (Math.min(iw, ih) / UNIT) * pixels);
    const data = url && (await picture(url).catch(() => undefined));
    if (!data) {
      missing.add('a picture that could not be loaded');
      return '';
    }
    const flip = item.is_flipped ? ` scale(-1 1) translate(${-iw} 0)` : '';
    const drawn =
      `<image href="${data}" width="${iw}" height="${ih}" preserveAspectRatio="none" opacity="${item.background_alpha ?? 1}" ` +
      `transform="translate(${ix} ${iy}) rotate(${item.image_rotation ?? 0})${flip}"/>`;
    const effect = item.effects?.[0];
    const matrix = effect && colorMatrix(effect);
    if (!matrix) return drawn;
    const id = `e${ids++}`;
    return `<filter id="${id}"><feColorMatrix type="matrix" values="${matrix}"/></filter><g filter="url(#${id})">${drawn}</g>`;
  }

  /** A run of letters. `anchor` is how much of it lies left of `x`: 0 starts there, 1 ends there. */
  async function letters(run: string, style: TextStyle, x: number, y: number, anchor = 0): Promise<string> {
    const scale = (style.size / POINTS_PER_UNIT) * UNIT;
    try {
      const left = anchor && (await fonts.metrics(style, run)).width(run) * scale * anchor;
      const { path, whole } = await fonts.outline(style, run);
      if (!whole) missing.add(`some characters in ${style.family}`);
      return path && `<path transform="translate(${x - left} ${y}) scale(${scale})" fill="${style.color}" d="${path}"/>`;
    } catch {
      missing.add(`text in ${style.family}`);
      return '';
    }
  }

  async function text(item: Item): Promise<string> {
    const drawn = await Promise.all(styledWords(item.text_document!).map(({ word, style, x, y }) => letters(word, style, x * UNIT, y * UNIT)));
    return `<g transform="translate(${TEXT_PADDING} ${TEXT_PADDING})">${drawn.join('')}</g>`;
  }

  /** A month of a calendar: seven columns, six rows, and the months before and after in the last two cells. */
  async function monthGrid(item: Item, w: number, h: number): Promise<string> {
    const [year, month] = [Number(item.year), Number(item.month)];
    const [days, names] = [gridStyle(item.number_font_style), gridStyle(item.weekday_font_style)];
    const [head, pad] = [WEEKDAYS_HEIGHT * UNIT, 0.0075 * UNIT];
    const [cellW, cellH] = [w / 7, (h - head) / 6];
    const em = (style: TextStyle) => (style.size / POINTS_PER_UNIT) * UNIT;
    const drawn: Array<string | Promise<string>> = [`<rect width="${w}" height="${h}" fill="#fff" opacity="0.6"/>`];
    // What is on the days lies under their numbers.
    const photoDays = new Set(page.content_items.map((i) => i.start_date));
    for (const own of page.content_items.filter(onDay)) {
      // The white behind an event only sets it off from a photo.
      const shown = own.type === DAY_EVENT && !photoDays.has(own.date) ? { ...own, style: { ...own.style, fill_alpha: 0 } } : own;
      drawn.push(draw(shown, w / 2 - item.rel_x * UNIT, h / 2 - item.rel_y * UNIT));
    }
    WEEKDAYS.forEach((day, i) => drawn.push(letters(day, names, (i + 0.5) * cellW, head / 2 + em(days) / 3, 0.5)));
    for (const { day, column, row } of daysOf(year, month)) {
      drawn.push(letters(String(day), days, (column + 1) * cellW - pad, row * cellH + pad + head + (3 * em(days)) / 4, 1));
    }
    const small = { ...names, size: names.size * 0.6, weight: 400 };
    for (const [column, step] of [[5, -1], [6, 1]] as const) {
      const at = new Date(Date.UTC(year, month - 1 + step));
      const [x, y, innerW, innerH] = [(column + 0.12) * cellW, head + (5 + 0.16) * cellH, 0.76 * cellW, 0.68 * cellH];
      const right = (c: number) => x + ((innerW * 15) / 14 / 7) * (c + 1) - innerW / 14;
      const title = `${at.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }).toUpperCase()} ‘${at.getUTCFullYear() % 100}`;
      drawn.push(letters(title, { ...small, weight: 700 }, x + innerW, y, 1));
      WEEKDAYS.forEach((day, i) => drawn.push(letters(day[0]!, { ...small, weight: 700 }, right(i), y + 0.2 * innerH, 1)));
      for (const { day, column: c, row } of daysOf(at.getUTCFullYear(), at.getUTCMonth() + 1)) {
        drawn.push(letters(String(day), { ...small, size: small.size * 0.75 }, right(c), y + (0.35 + 0.15 * row) * innerH, 1));
      }
    }
    const rows = Array.from({ length: 6 }, (_, i) => `M0 ${head + i * cellH}H${w}`);
    const columns = Array.from({ length: 6 }, (_, i) => `M${(i + 1) * cellW} 0V${h}`);
    drawn.push(`<path d="M0 0H${w}V${h}H0Z" fill="none" stroke="#000" stroke-width="30"/><path d="${[...rows, ...columns].join('')}" stroke="#000" stroke-width="15"/>`);
    return (await Promise.all(drawn)).join('');
  }

  async function content(item: Item, w: number, h: number): Promise<string> {
    if (item.type === 'page_month_item') return monthGrid(item, w, h);
    if (isText(item)) return item.text_document ? text(item) : '';
    if (item.type === 'page_photo_item' || onDay(item)) {
      const photo = project.photos.find((p) => p.id === item.photo?.id);
      return photo ? image(photo, item, w, h) : rect(w, h, '#d9d9d9');
    }
    const asset = item.sticker ?? item.background;
    return asset ? image(asset, item, w, h) : '';
  }

  /** `centerX` and `centerY` are where the center of the page is. */
  async function draw(item: Item, centerX = pageW / 2, centerY = pageH / 2): Promise<string> {
    const left = NOT_DRAWN[item.type];
    if (left) {
      missing.add(left);
      return '';
    }
    const style: ItemStyle = item.style ?? {};
    const border = (style.border_thickness ?? 0) * UNIT;
    const [w, h] = [item.rel_width * UNIT, item.rel_height * UNIT];
    const shape = style.shape?.path_commands ?? RECTANGLE;
    const round = item.border_radius && shape.length <= 5 ? item.border_radius : 0;
    // A heart's picture reaches a little under its border.
    const inset = border * (style.shape?.id === HEART ? 0.9 : 1);
    const [cw, ch] = [w - 2 * inset, h - 2 * inset];
    let inside = await content(item, w, h);
    if (style.fill_alpha) inside = rect(cw, ch, color(style.fill_color, style.fill_alpha)) + inside;
    if (!isText(item) && item.type !== 'page_month_item') {
      const id = `c${ids++}`;
      const clip = round ? roundedPath(cw, ch, round - border / 50) : shapePath(shape, cw, ch);
      inside = `<clipPath id="${id}"><path d="${clip}"/></clipPath><g clip-path="url(#${id})">${inside}</g>`;
    }
    inside = `<g transform="translate(${inset} ${inset})">${inside}</g>`;
    if (border > 0) {
      const line = round ? roundedPath(w - border, h - border, round) : shapePath(shape, w - border, h - border);
      inside += `<path transform="translate(${border / 2} ${border / 2})" d="${line}" fill="none" stroke="${color(style.border_color)}" stroke-width="${border + 10}" stroke-linecap="square"/>`;
    }
    const [x, y] = [centerX + (item.rel_x - item.rel_width / 2) * UNIT, centerY + (item.rel_y - item.rel_height / 2) * UNIT];
    const placed = `<g opacity="${style.transparency_alpha ?? 1}" transform="translate(${x} ${y}) rotate(${item.rotation ?? 0})">${inside}</g>`;
    return shadow(style, placed);
  }

  function shadow(style: ItemStyle, drawn: string): string {
    const { drop_shadow_distance: far = 0, drop_shadow_angle: angle = 0, drop_shadow_blur_x: bx = 0, drop_shadow_blur_y: by = 0 } = style;
    if (!style.drop_shadow_alpha || !(far || angle || bx || by)) return drawn;
    const turn = (angle * Math.PI) / 180;
    const [dx, dy] = [Math.cos(turn) * far, Math.sin(turn) * far];
    const blur = (style.drop_shadow_strength ?? 0) * (Math.min(width, height) >= 14 ? 0.25 : 0.5) * UNIT;
    const id = `s${ids++}`;
    return (
      `<filter id="${id}" x="${dx - 0.4}" y="${dy - 0.4}" width="1.8" height="1.8"><feDropShadow dx="${dx * UNIT}" dy="${dy * UNIT}" ` +
      `stdDeviation="${bx * blur} ${by * blur}" flood-color="${color(style.drop_shadow_color)}" flood-opacity="${style.drop_shadow_alpha}"/></filter><g filter="url(#${id})">${drawn}</g>`
    );
  }

  const background = page.background && ({ ...page.background, type: 'page_background_item' } as Item);
  // Foil is printed last, so it is always on top.
  const items = page.content_items.filter((i) => !onDay(i)).sort((a, b) => Number(a.sticker?.is_foil ?? false) - Number(b.sticker?.is_foil ?? false));
  const layers: string[] = [];
  for (const item of background ? [background, ...items] : items) layers.push(await draw(item));
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageW} ${pageH}">${rect(pageW, pageH, '#ffffff')}${layers.join('')}</svg>`,
    missing: [...missing],
  };
}

