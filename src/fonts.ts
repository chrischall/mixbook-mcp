// The fonts Mixbook's editor loads, read to measure words and to draw a preview of a page. They are licensed fonts: kept in memory, never saved.
import { McpToolError, fetchBounded } from '@chrischall/mcp-utils';
import { create, registerFormat, type Font } from 'fontkit/core';
import { WOFFFont } from 'fontkit/formats/WOFFFont';
import type { FontMetrics, TextStyle } from './text.js';

// Only what Mixbook's fonts need. The main entry of fontkit reads data files for other scripts from disk, which a
// bundle does not have.
registerFormat(WOFFFont);

export const FONTS_URL = 'https://mixbook.s3.amazonaws.com/html-fonts/current/';
const MAX_FONT_BYTES = 8 * 1024 * 1024;

interface Face {
  weight: number;
  style: string;
  unicodeRangeName: string;
}
type Catalog = Array<{ family: string; faces: Face[] }>;

/** Mixbook splits every font into three files by character. */
const rangeOf = (char: string): string | undefined => {
  const code = char.codePointAt(0)!;
  if (code < 0x80) return 'latin-basic';
  if (code < 0x100) return 'latin-1';
  return code >= 0x2000 && code < 0x2070 ? 'punctuation' : undefined;
};

/** The parts of a word that come from one font file. A part without a file is left out. */
const runsOf = (word: string, fonts: Map<string, Font>): Array<{ font: Font; run: string }> =>
  [...word.matchAll(/[\x00-\x7f]+|[\x80-\xff]+|[\u2000-\u206f]+/g)].flatMap(([run]) => {
    const font = fonts.get(rangeOf(run)!);
    return font ? [{ font, run }] : [];
  });

/** Characters that print nothing in any font. */
const INVISIBLE = /[\s\u00ad\u200b-\u200f\ufeff]/g;
const has = (fonts: Map<string, Font>, char: string): boolean => Boolean(fonts.get(rangeOf(char) ?? '')?.hasGlyphForCodePoint(char.codePointAt(0)!));

const cannotPrint = (char: string, family: string): McpToolError =>
  new McpToolError(`mixbook-mcp: the font ${family} cannot print "${char}".`, {
    hint: 'Leave that character out. Emoji and most non-Latin letters are not in Mixbook fonts. Nothing was changed.',
  });

export class FontLibrary {
  private catalog: Promise<Catalog> | undefined;
  private readonly files = new Map<string, Promise<Font>>();

  /** Metrics for a style, with every character of `text` known to be in the font. */
  async metrics(style: TextStyle, text: string): Promise<FontMetrics> {
    const fonts = await this.load(style, text);
    for (const char of new Set(text.replace(/\s/g, ''))) {
      if (!has(fonts, char)) throw cannotPrint(char, style.family);
    }
    const base = fonts.get('latin-basic')!;
    return {
      ascent: base.hhea.ascent / base.unitsPerEm,
      descent: -base.hhea.descent / base.unitsPerEm,
      width: (word) => runsOf(word, fonts).reduce((total, { font, run }) => total + font.layout(run).advanceWidth / font.unitsPerEm, 0),
    };
  }

  /** The outline of a word as SVG path data, in ems from the start of its baseline. `whole` is false if the font lacks a character. */
  async outline(style: TextStyle, word: string): Promise<{ path: string; whole: boolean }> {
    const fonts = await this.load(style, word);
    let x = 0;
    let path = '';
    for (const { font, run } of runsOf(word, fonts)) {
      const { glyphs, positions } = font.layout(run);
      const em = 1 / font.unitsPerEm;
      glyphs.forEach((glyph, i) => {
        const { xOffset, yOffset, xAdvance } = positions[i]!;
        path += glyph.path.translate(xOffset, yOffset).scale(em, -em).translate(x, 0).toSVG();
        x += xAdvance * em;
      });
    }
    return { path, whole: [...word.replace(INVISIBLE, '')].every((char) => has(fonts, char)) };
  }

  /** The files of a font that hold the characters of `text`, by range. */
  private async load(style: TextStyle, text: string): Promise<Map<string, Font>> {
    const faces = await this.faces(style.family);
    const weight = style.weight > 500 ? 700 : 400;
    const slant = style.italic ? 'italic' : 'normal';
    const ranges = new Set(['latin-basic', ...[...text.replace(/\s/g, '')].map(rangeOf)]);
    const fonts = new Map<string, Font>();
    for (const range of ranges) {
      const face = faces
        .filter((f) => f.unicodeRangeName === range)
        .sort((a, b) => Number(b.style === slant) - Number(a.style === slant) || Math.abs(a.weight - weight) - Math.abs(b.weight - weight))[0];
      if (face) fonts.set(range!, await this.file(`${style.family.toLowerCase().replace(/\s/g, '-')}_${face.weight > 500 ? 700 : 400}_${face.style}_${range}.css`));
    }
    if (!fonts.has('latin-basic')) throw this.unknownFont(style.family);
    return fonts;
  }

  private unknownFont(family: string): McpToolError {
    return new McpToolError(`mixbook-mcp: Mixbook has no font called "${family}".`, { hint: 'Leave the font out to keep the one on the page.' });
  }

  private async faces(family: string): Promise<Face[]> {
    this.catalog ??= this.fetch('supported_fonts.json', 'json').then((c) => c as Catalog);
    try {
      const found = (await this.catalog).find((f) => f.family === family);
      if (!found) throw this.unknownFont(family);
      return found.faces;
    } catch (err) {
      if (!(err instanceof McpToolError && /no font called/.test(err.message))) this.catalog = undefined;
      throw err;
    }
  }

  private file(css: string): Promise<Font> {
    let file = this.files.get(css);
    if (!file) {
      file = this.loadFile(css);
      this.files.set(css, file);
      file.catch(() => this.files.delete(css));
    }
    return file;
  }

  private async loadFile(css: string): Promise<Font> {
    const sheet = (await this.fetch(encodeURIComponent(css), 'text')) as string;
    const name = /url\(["']?([\w.-]+\.woff)["']?\)/.exec(sheet)?.[1];
    if (!name) throw new McpToolError('mixbook-mcp: could not read a Mixbook font.', { hint: 'Mixbook may have changed its fonts. Nothing was changed.' });
    return create(Buffer.from((await this.fetch(name, 'bytes')) as Uint8Array)) as Font;
  }

  private async fetch(name: string, read: 'json' | 'text' | 'bytes'): Promise<unknown> {
    const res = await fetchBounded(FONTS_URL + name, { redirect: 'error' }, { read, maxBytes: MAX_FONT_BYTES, service: 'Mixbook fonts' });
    if (res.status !== 200) {
      throw new McpToolError(`mixbook-mcp: could not load a Mixbook font (HTTP ${res.status}).`, { hint: 'Try again. Nothing was changed.' });
    }
    return res.body;
  }
}
