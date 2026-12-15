// Laying out the text of a Mixbook page.
//
// Mixbook prints text only from the word positions (`flow`) saved beside it. Its editor measures them in the
// browser. Text saved without them is accepted and then prints as nothing, so they are worked out here.
import { McpToolError } from '@chrischall/mcp-utils';

/** A font size is in points; this many make one page unit (the page's shorter side). */
const POINTS_PER_UNIT = 576;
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
  o: number;
  l: number;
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
const paragraphs = (doc: string) => [...doc.matchAll(/<p\b[^>]*\btext-align="(\w+)"[^>]*>([\s\S]*?)<\/p>/g)];

/** The words of a saved text, one line per paragraph. */
export function readText(doc: string): string {
  return paragraphs(doc)
    .map((p) => decode(p[2]!.replace(/<[^>]*>/g, '')))
    .join('\n');
}

/** How a saved text looks, from its first styled run. */
export function readStyle(doc: string): TextStyle {
  const first = paragraphs(doc).find((p) => p[2]!.includes('<s ')) ?? paragraphs(doc)[0];
  if (!first) return DEFAULT_STYLE;
  const attr = (name: string): string | undefined => new RegExp(`<s [^>]*\\b${name}="([^"]*)"`).exec(first[2]!)?.[1];
  return {
    family: decode(attr('font-family') ?? DEFAULT_STYLE.family),
    weight: Number(attr('font-weight') ?? DEFAULT_STYLE.weight),
    italic: attr('font-style') === 'italic',
    size: Number(attr('font-size') ?? DEFAULT_STYLE.size),
    color: attr('color') ?? DEFAULT_STYLE.color,
    lineHeight: Number(attr('line-height') ?? DEFAULT_STYLE.lineHeight),
    align: first[1] as Align,
  };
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
