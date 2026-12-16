import { describe, expect, it } from 'vitest';
import { fitText, readStyle, readText, styledWords, tidyText, writeDoc, type FontMetrics, type TextStyle } from '../src/text.js';

// Every letter half an em wide, with round numbers for the line.
const font: FontMetrics = { ascent: 0.8, descent: 0.2, width: (t) => t.length / 2 };
const style: TextStyle = { family: 'Futura', weight: 400, italic: false, size: 57.6, color: '#112233', lineHeight: 1, align: 'left' };
const em = 0.1; // 57.6 points
const padding = 6 / 576;

describe('reading a saved text', () => {
  const doc =
    '<p align="right"><font face="Futura" size="18">OLD COPY</font></p>' +
    '<p text-align="right"><s font-family="Avenir Next" font-weight="700" font-style="italic" font-size="18" color="#0F0F0F" line-height="1">Tom &amp; Ann&#39;s &#x2019;26</s></p>' +
    '<p text-align="right"></p>';

  it('reads the copy in use, one line per paragraph', () => {
    expect(readText(doc)).toBe('Tom & Ann\'s ’26\n');
    expect(readText('')).toBe('');
    expect(readText('<p text-align="left">&bogus; &nbsp;x</p>')).toBe('&bogus;  x');
  });

  it('reads a text without an alignment, as the Mac app saves an event', () => {
    const event = '<p><s font-family="Futura" font-size="10" color="#000000">Ann&#39;s Birthday</s></p>';
    expect(readText(event)).toBe("Ann's Birthday");
    expect(readStyle(event)).toMatchObject({ family: 'Futura', size: 10, align: 'left' });
  });

  it('reads the style of the first run', () => {
    expect(readStyle(doc)).toEqual({ family: 'Avenir Next', weight: 700, italic: true, size: 18, color: '#0F0F0F', lineHeight: 1, align: 'right' });
  });

  it('has a default for text without a style', () => {
    expect(readStyle('')).toMatchObject({ family: 'Futura', size: 18, align: 'left' });
    expect(readStyle('<p text-align="center"></p>')).toMatchObject({ family: 'Futura', weight: 400, lineHeight: 1.14, color: '#000000', align: 'center' });
  });

  it('writes what it reads', () => {
    const written = writeDoc('a < b & "c"\nd', { ...style, italic: true });
    expect(readText(written)).toBe('a < b & "c"\nd');
    expect(readStyle(written)).toEqual({ ...style, italic: true });
  });
});

it('swaps the same characters as the Mixbook editor', () => {
  expect(tidyText('a b\r\nc… d‐e •\u0007')).toBe('a b\nc... d-e .');
  expect(tidyText('Grandma’s “day” — yes')).toBe('Grandma’s “day” — yes');
});

describe('laying text out', () => {
  const fit = (text: string, over: Partial<TextStyle> = {}, box = { width: 0.5 + padding, height: 1 }) =>
    fitText(text, { ...style, ...over }, font, box);

  it('places every word on its baseline', () => {
    const { document, size, height } = fit('ab cd');
    expect(size).toBe(57.6);
    expect(height).toBeCloseTo(em);
    expect(document.flow).toEqual([
      { x: 0, y: 0.08, w: 0.1, h: 0.1, a: 0.08, d: 0.02, o: 0, l: 2 },
      { x: 0.15, y: 0.08, w: 0.1, h: 0.1, a: 0.08, d: 0.02, o: 3, l: 2 },
    ]);
    expect(readText(document.doc)).toBe('ab cd');
  });

  it('aligns each line', () => {
    expect(fit('abcd', { align: 'center' }).document.flow[0]!.x).toBeCloseTo(0.15);
    expect(fit('abcd', { align: 'right' }).document.flow[0]!.x).toBeCloseTo(0.3);
  });

  it('wraps at spaces and continues the offsets over line breaks', () => {
    const flow = fit('abcdef ghijk\nlm').document.flow;
    expect(flow.map((w) => [w.o, w.l, w.x])).toEqual([[0, 6, 0], [7, 5, 0], [12, 2, 0]]);
    expect(flow.map((w) => w.y)).toEqual([0.08, 0.18, 0.28]);
  });

  it('keeps the space of an empty line', () => {
    expect(fit('a\n\nb').document.flow.map((w) => w.y)).toEqual([0.08, 0.28]);
  });

  it('makes text smaller until it fits', () => {
    const { size, document } = fit('abcdefghijkl'); // 0.6 wide at full size, in 0.5
    expect(size).toBeCloseTo(47.6);
    expect(readStyle(document.doc).size).toBeCloseTo(47.6);
    expect(fit('a\nb\nc', {}, { width: 1, height: 0.2 }).size).toBeLessThan(40);
  });

  it('refuses text that cannot fit, and leaves small text at its size', () => {
    expect(() => fit('x'.repeat(200))).toThrow(/does not fit/);
    expect(fit('hi', { size: 5 }).size).toBe(5);
  });
});

describe('the words of a saved text, with their places', () => {
  it('gives each word the look of the run it is in', () => {
    const doc = '<p text-align="left"><s font-family="Futura" color="#111111">Tom &amp; <s font-weight="700" color="#222222">Ann</s> x</s></p>';
    const flow = [{ o: 0, l: 3 }, { o: 4, l: 1 }, { o: 6, l: 3 }, { o: 10, l: 1 }].map((w, i) => ({ x: i, y: 1, w: 0, h: 0, a: 0, d: 0, ...w }));
    expect(styledWords({ doc, flow }).map((w) => [w.word, w.x, w.style.color, w.style.weight])).toEqual([
      ['Tom', 0, '#111111', 400], ['&', 1, '#111111', 400], ['Ann', 2, '#222222', 700], ['x', 3, '#111111', 400],
    ]);
  });
  it('reads an old text, which does not say which word is where', () => {
    const at = { x: 0, y: 0, w: 0, h: 0, a: 0, d: 0 };
    expect(styledWords({ doc: writeDoc('one two', style), flow: [at, at, at] }).map((w) => w.word)).toEqual(['one', 'two']);
    expect(styledWords({ doc: writeDoc('one', style), flow: [{ ...at, o: 50, l: 1 }] })).toMatchObject([{ word: '', style }]);
  });
  it('places what fitText wrote', () => {
    const { document } = fitText('ab cd\nef', style, font, { width: 0.5, height: 1 });
    expect(styledWords(document).map((w) => [w.word, w.y])).toEqual([['ab', 0.08], ['cd', 0.08], ['ef', 0.18]]);
  });
});
