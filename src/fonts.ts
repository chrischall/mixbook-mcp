// The fonts Mixbook's editor loads, read only to measure words. They are licensed fonts: kept in memory, never saved.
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

const cannotPrint = (char: string, family: string): McpToolError =>
  new McpToolError(`mixbook-mcp: the font ${family} cannot print "${char}".`, {
    hint: 'Leave that character out. Emoji and most non-Latin letters are not in Mixbook fonts. Nothing was changed.',
  });

export class FontLibrary {
  private catalog: Promise<Catalog> | undefined;
  private readonly files = new Map<string, Promise<Font>>();

  /** Metrics for a style, with every character of `text` known to be in the font. */
  async metrics(style: TextStyle, text: string): Promise<FontMetrics> {
    const faces = await this.faces(style.family);
    const load = async (range: string): Promise<Font | undefined> => {
      const weight = style.weight > 500 ? 700 : 400;
      const slant = style.italic ? 'italic' : 'normal';
      const face = faces
        .filter((f) => f.unicodeRangeName === range)
        .sort((a, b) => Number(b.style === slant) - Number(a.style === slant) || Math.abs(a.weight - weight) - Math.abs(b.weight - weight))[0];
      return face && this.file(`${style.family.toLowerCase().replace(/\s/g, '-')}_${face.weight > 500 ? 700 : 400}_${face.style}_${range}.css`);
    };
    const base = await load('latin-basic');
    if (!base) throw this.unknownFont(style.family);
    const fonts = new Map<string, Font>([['latin-basic', base]]);
    for (const char of new Set(text.replace(/\s/g, ''))) {
      const range = rangeOf(char);
      if (range && !fonts.has(range)) {
        const font = await load(range);
        if (font) fonts.set(range, font);
      }
      if (!range || !fonts.get(range)?.hasGlyphForCodePoint(char.codePointAt(0)!)) throw cannotPrint(char, style.family);
    }
    return {
      ascent: base.hhea.ascent / base.unitsPerEm,
      descent: -base.hhea.descent / base.unitsPerEm,
      width: (word) => {
        let total = 0;
        for (const [run] of word.matchAll(/[\x00-\x7f]+|[\x80-\xff]+|[ -⁯]+/g)) {
          const font = fonts.get(rangeOf(run)!)!;
          total += font.layout(run).advanceWidth / font.unitsPerEm;
        }
        return total;
      },
    };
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
