// Laying out the text of a Mixbook page.
//
// Mixbook prints text only from the word positions (`flow`) saved beside it. Its editor measures them in the
// browser. Text saved without them is accepted and then prints as nothing, so they are worked out here.
import { McpToolError } from '@chrischall/mcp-utils';

/** A font size is in points; this many make one page unit (the page's shorter side). */
export const POINTS_PER_UNIT = 576;
/** The editor keeps 3 points clear at the left and right of a text box. */
const SIDE_PADDING = (2 * 3) / POINTS_PER_UNIT;
const SMALLEST_SIZE = 8;
/** How far past its box text may go before it counts as too long; box sizes are rounded by about this much. */
const TOLERANCE = 0.002;

export type Align = 'left' | 'center' | 'right' | 'justify';

export interface TextStyle {
  family: string;
  weight: number;
  italic: boolean;
  size: number;
  color: string;
  lineHeight: number;
  align: Align;
}

/** What a font says about itself. Everything is in ems. */
export interface FontMetrics {
  ascent: number;
  descent: number;
  width(text: string): number;
}

/** One word: where its baseline starts, its box, and which characters of the text it is. */
export interface FlowWord {
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
  d: number;
  o?: number;
  l?: number;
}

export interface TextDocument {
  doc: string;
  flow: FlowWord[];
}

const DEFAULT_STYLE: TextStyle = {
  family: 'Futura',
  weight: 400,
  italic: false,
  size: 18,
  color: '#000000',
  lineHeight: 1.14,
  align: 'left',
};

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string): string =>
  s.replace(/&(#x?[\da-f]+|\w+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole;
    return String.fromCodePoint(name[1]!.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  });
const encode = (s: string): string =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// A document can hold every paragraph twice: an old <font> copy with `align`, then the one in use with `text-align`.
// A document with no `text-align` at all, such as an event of the Mac app, has one copy.
function paragraphs(doc: string): Array<{ whole: string; align?: Align; inside: string }> {
  const all = [...doc.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)].map(([whole, tag, inside]) => ({ whole, align: /\btext-align="(\w+)"/.exec(tag!)?.[1] as Align | undefined, inside: inside! }));
  const inUse = all.filter((p) => p.align);
  return inUse.length ? inUse : all;
}

/** The words of a saved text, one line per paragraph. */
export function readText(doc: string): string {
  return paragraphs(doc)
    .map((p) => decode(p.inside.replace(/<[^>]*>/g, '')))
    .join('\n');
}

/** The parts of a style that a tag sets. */
function readAttributes(tag: string): Partial<TextStyle> {
  const attr = (name: string): string | undefined => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
  const [family, weight, slant, size, color, lineHeight] = ['font-family', 'font-weight', 'font-style', 'font-size', 'color', 'line-height'].map(attr);
  return {
    ...(family ? { family: decode(family) } : {}),
    ...(weight ? { weight: Number(weight) } : {}),
    ...(slant ? { italic: slant === 'italic' } : {}),
    ...(size ? { size: Number(size) } : {}),
    ...(color ? { color } : {}),
    ...(lineHeight ? { lineHeight: Number(lineHeight) } : {}),
  };
}

/** How a saved text looks, from its first styled run. */
export function readStyle(doc: string): TextStyle {
  const first = paragraphs(doc).find((p) => p.inside.includes('<s ')) ?? paragraphs(doc)[0];
  return first ? { ...DEFAULT_STYLE, ...readAttributes(/<s [^>]*>/.exec(first.inside)?.[0] ?? ''), ...(first.align ? { align: first.align } : {}) } : DEFAULT_STYLE;
}

/** Every placed word of a saved text, with how it looks. */
export function styledWords({ doc, flow }: TextDocument): Array<{ word: string; style: TextStyle; x: number; y: number }> {
  const base = readStyle(doc);
  const open: Array<Partial<TextStyle>> = [];
  const runs: Array<{ text: string; style: TextStyle }> = [];
  for (const [, close, attributes, text] of doc.matchAll(/<(\/?)\w+([^>]*)>|([^<]+)/g)) {
    if (text !== undefined) runs.push({ text: decode(text), style: Object.assign({}, base, ...open) as TextStyle });
    else if (close) open.pop();
    else open.push(readAttributes(attributes!));
  }
  const all = runs.map((r) => r.text).join('');
  const styleAt = (offset: number): TextStyle => {
    for (const { text, style } of runs) {
      if (offset < text.length) return style;
      offset -= text.length;
    }
    return base;
  };
  // Old texts do not say which characters a word is; their words are in order.
  const inOrder = [...all.matchAll(/\S+/g)];
  return flow.flatMap((w, i) => {
    const offset = w.o ?? inOrder[i]?.index;
    if (offset === undefined) return [];
    return [{ word: all.slice(offset, offset + (w.l ?? inOrder[i]![0].length)), style: styleAt(offset), x: w.x, y: w.y }];
  });
}

/** The character swaps Mixbook's editor makes on typed text, so that both save the same thing. */
export function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f]/g, '')
    .replace(/[  -​  　]/g, ' ')
    .replace(/[­‐-‒―]/g, '-')
    .replace(/•/g, '.')
    .replace(/…/g, '...');
}

export function writeDoc(text: string, style: TextStyle): string {
  const run =
    `<s font-family="${encode(style.family)}" font-weight="${style.weight}" font-style="${style.italic ? 'italic' : 'normal'}" ` +
    `font-size="${style.size}" color="${style.color}" line-height="${style.lineHeight}">`;
  return text
    .split('\n')
    .map((line) => `<p text-align="${style.align}">${run}${encode(line)}</s></p>`)
    .join('');
}

const round = (n: number): number => Math.round(n * 1e7) / 1e7;

/** Break the text into lines as a browser does and place every word. */
function layOut(text: string, style: TextStyle, font: FontMetrics, boxWidth: number) {
  const em = style.size / POINTS_PER_UNIT;
  const room = boxWidth - SIDE_PADDING;
  const space = font.width(' ') * em;
  const height = style.lineHeight * em;
  // The browser rounds the parts of a line to whole pixels, at 1000 to the page unit.
  const px = (n: number) => Math.round(n * em * 1000);
  const baseline = Math.floor((height * 1000 - px(font.ascent) - px(font.descent)) / 2 + px(font.ascent)) / 1000;

  const flow: FlowWord[] = [];
  let widest = 0;
  let row = 0;
  let offset = 0;
  const placeRow = (words: Array<{ x: number; w: number; o: number; l: number }>, used: number) => {
    const left = style.align === 'center' ? (room - used) / 2 : style.align === 'right' ? room - used : 0;
    for (const { x, w, o, l } of words) {
      flow.push({ x: round(left + x), y: round(row * height + baseline), w: round(w), h: round(height), a: round(baseline), d: round(height - baseline), o, l });
    }
    row++;
  };
  for (const line of text.split('\n')) {
    let words: Array<{ x: number; w: number; o: number; l: number }> = [];
    let used = 0;
    for (const { 0: word, index } of line.matchAll(/\S+/g)) {
      const w = font.width(word) * em;
      widest = Math.max(widest, w);
      if (words.length > 0 && used + space + w > room) {
        placeRow(words, used);
        words = [];
        used = 0;
      }
      const x = words.length > 0 ? used + space : 0;
      words.push({ x, w, o: offset + index, l: word.length });
      used = x + w;
    }
    placeRow(words, used);
    offset += line.length; // the offsets run on from line to line without counting the break
  }
  return { flow, height: row * height, fits: widest <= room + TOLERANCE };
}

/** Where the words of a saved text go when nothing is made to fit, each paragraph in the style it begins with. */
export async function flowOf(doc: string, measure: (style: TextStyle, text: string) => Promise<FontMetrics>, boxWidth: number): Promise<FlowWord[]> {
  const flow: FlowWord[] = [];
  let [top, offset] = [0, 0];
  for (const { whole: paragraph } of paragraphs(doc)) {
    const [style, text] = [readStyle(paragraph), readText(paragraph)];
    const part = layOut(text, style, await measure(style, text), boxWidth);
    flow.push(...part.flow.map((w) => ({ ...w, y: round(w.y + top), o: w.o! + offset })));
    top += part.height;
    offset += text.length;
  }
  return flow;
}

export interface FittedText {
  document: TextDocument;
  size: number;
  /** Height the text takes up, in page units. */
  height: number;
}

/** Lay the text out in its box, making it smaller a point at a time if it does not fit. */
export function fitText(text: string, style: TextStyle, font: FontMetrics, box: { width: number; height: number }): FittedText {
  for (let size = style.size; size >= Math.min(SMALLEST_SIZE, style.size); size--) {
    const at = { ...style, size };
    const { flow, height, fits } = layOut(text, at, font, box.width);
    if (fits && height <= box.height + TOLERANCE) return { document: { doc: writeDoc(text, at), flow }, size, height: round(height) };
  }
  throw new McpToolError('mixbook-mcp: that text does not fit in its box, even at the smallest size.', {
    hint: 'Shorten it, or use a larger text box on the page. Nothing was changed.',
  });
}
