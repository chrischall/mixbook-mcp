import { beforeEach, expect, it, vi } from 'vitest';
import { FONTS_URL, FontLibrary } from '../src/fonts.js';
import { STYLE } from './_mixbook.js';

// A stand-in for fontkit: Mixbook's fonts are licensed, so none is kept here. The "file" says which characters it has.
vi.mock('fontkit/core', () => ({
  registerFormat: vi.fn(),
  create: (bytes: Buffer) => {
    const { chars, wide } = JSON.parse(bytes.toString()) as { chars: string; wide: number };
    return {
      unitsPerEm: 1000, hhea: { ascent: 900, descent: -300 },
      hasGlyphForCodePoint: (code: number) => chars.includes(String.fromCodePoint(code)),
      layout: (run: string) => ({ advanceWidth: run.length * wide }),
    };
  },
}));

const face = (weight: number, style: string, unicodeRangeName: string) => ({ weight, style, unicodeRangeName });
let files: Record<string, string | number>;
let asked: string[];
beforeEach(() => {
  files = {
    'supported_fonts.json': JSON.stringify([
      { family: 'Avenir Next', faces: [face(400, 'normal', 'latin-basic'), face(700, 'normal', 'latin-basic'), face(400, 'italic', 'latin-basic'), face(400, 'normal', 'latin-1'), face(400, 'normal', 'punctuation')] },
      { family: 'Basic', faces: [face(400, 'normal', 'latin-basic')] },
      { family: 'Odd', faces: [face(400, 'normal', 'cyrillic')] },
    ]),
    'reg.woff': JSON.stringify({ chars: 'abc d’', wide: 500 }),
    'bold.woff': JSON.stringify({ chars: 'abc', wide: 600 }),
    'ital.woff': JSON.stringify({ chars: 'abc', wide: 400 }),
    'one.woff': JSON.stringify({ chars: 'é', wide: 550 }),
    'punct.woff': JSON.stringify({ chars: '’', wide: 200 }),
    'avenir-next_400_normal_latin-basic.css': 'src: url("reg.woff")',
    'avenir-next_700_normal_latin-basic.css': 'src: url(bold.woff)',
    'avenir-next_400_italic_latin-basic.css': "src: url('ital.woff')",
    'avenir-next_400_normal_latin-1.css': 'src: url(one.woff)',
    'avenir-next_400_normal_punctuation.css': 'src: url(punct.woff)',
    'basic_400_normal_latin-basic.css': 'nothing here',
  };
  asked = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const name = url.slice(FONTS_URL.length);
    asked.push(name);
    const body = files[name];
    return typeof body === 'string' ? new Response(body) : new Response('', { status: body ?? 404 });
  });
});
const avenir = { ...STYLE, family: 'Avenir Next' };

it('measures each character with the font file that has it', async () => {
  const font = await new FontLibrary().metrics(avenir, 'abé’c');
  expect(font).toMatchObject({ ascent: 0.9, descent: 0.3 });
  expect(font.width('abé’c')).toBeCloseTo(0.5 * 3 + 0.55 + 0.2);
});

it('picks the face for the weight and slant', async () => {
  const fonts = new FontLibrary();
  expect((await fonts.metrics({ ...avenir, weight: 700 }, 'a')).width('a')).toBe(0.6);
  expect((await fonts.metrics({ ...avenir, italic: true }, 'a')).width('a')).toBe(0.4);
});

it('loads each file once', async () => {
  const fonts = new FontLibrary();
  await fonts.metrics(avenir, 'a');
  await fonts.metrics(avenir, 'b');
  expect(asked).toEqual(['supported_fonts.json', 'avenir-next_400_normal_latin-basic.css', 'reg.woff']);
});

it('refuses a character the font cannot print', async () => {
  const fonts = new FontLibrary();
  await expect(fonts.metrics(avenir, 'a😀')).rejects.toThrow(/cannot print "😀"/);
  await expect(fonts.metrics(avenir, 'az')).rejects.toThrow(/cannot print "z"/);
  files['basic_400_normal_latin-basic.css'] = 'url(reg.woff)';
  await expect(fonts.metrics({ ...STYLE, family: 'Basic' }, 'é')).rejects.toThrow(/cannot print "é"/);
});

it('refuses a font it does not know or cannot read', async () => {
  const fonts = new FontLibrary();
  await expect(fonts.metrics({ ...STYLE, family: 'Comic Sans' }, 'a')).rejects.toThrow(/no font called "Comic Sans"/);
  await expect(fonts.metrics({ ...STYLE, family: 'Odd' }, 'a')).rejects.toThrow(/no font called "Odd"/);
  await expect(fonts.metrics({ ...STYLE, family: 'Basic' }, 'a')).rejects.toThrow(/could not read a Mixbook font/);
  expect(asked.filter((n) => n === 'supported_fonts.json')).toHaveLength(1);
});

it('tries again after a failed download', async () => {
  const fonts = new FontLibrary();
  const list = files['supported_fonts.json']!;
  files['supported_fonts.json'] = 503;
  await expect(fonts.metrics(avenir, 'a')).rejects.toThrow(/HTTP 503/);
  files['supported_fonts.json'] = list;
  expect((await fonts.metrics(avenir, 'a')).width('a')).toBe(0.5);
});
