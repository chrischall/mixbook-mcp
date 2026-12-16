import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseToolResult, textOf, type TestHarness } from '@chrischall/mcp-utils/test';
import { modernDoc } from '../src/old-text.js';
import { flowOf, readStyle, readText } from '../src/text.js';
import { makeProject, page, photoItem, startTools, textItem, type FakeMixbook } from './_mixbook.js';

const font = (face: string, size: number, text: string) => `<FONT FACE="${face}" SIZE="${size}" COLOR="#333333" LETTERSPACING="0" KERNING="0">${text}</FONT>`;

describe('a text in the old format', () => {
  it('becomes the document that the editor makes of it', () => {
    const doc = modernDoc(`<P ALIGN="CENTER">${font('Trebuchet MS', 20, 'JOY &amp; <B>PEACE</B> <I>now</I>')}</P><P ALIGN="LEFT">${font('Trebuchet MS', 9, '')}</P>`);
    expect(readText(doc)).toBe('JOY & PEACE now\n');
    expect(readStyle(doc)).toEqual({ family: 'Trebuchet MS', weight: 400, italic: false, size: 20, color: '#333333', lineHeight: 1.17, align: 'center' });
    expect(doc).toMatch(/font-weight="700"[^>]*>PEACE</);
    expect(doc).toMatch(/font-style="italic"[^>]*>now</);
    expect(doc).toMatch(/<p text-align="left"><s [^>]*font-size="9"[^>]*><\/s><\/p>$/);
  });
  it('takes the fonts that replaced the old ones', () => {
    const style = (face: string) => readStyle(modernDoc(`<P>${font(face, 12, 'x')}</P>`));
    expect(style('Honey Script')).toMatchObject({ family: 'Melany Lane', lineHeight: 0.99, align: 'left' });
    expect(style('Didot Demi')).toMatchObject({ family: 'Didot', weight: 700, lineHeight: 1.18 });
    expect(style('Pacifico')).toMatchObject({ family: 'Pacifico', lineHeight: 1.14 });
    expect(style('Arial')).toMatchObject({ family: 'Futura', lineHeight: 1.3 });
  });
  it('keeps what Mixbook fills in, and text outside a paragraph', () => {
    expect(modernDoc(`<P ALIGN="LEFT">${font('Futura', 13, '<A HREF="event:%7B%22variable%22%7D">January</A>')}</P>`)).toContain('variable="%7B%22variable%22%7D">January<');
    expect(readText(modernDoc('Hello'))).toBe('Hello');
    const nested = modernDoc('<P><FONT FACE="Futura" SIZE="30">a<FONT COLOR="#ff0000">b</FONT></FONT><A>c</A><U>d</U></P>');
    expect(readText(nested)).toBe('abcd');
    expect(nested).toMatch(/font-size="30" color="#ff0000">b/);
  });
  it('is laid out a paragraph at a time, each in its own size', async () => {
    const doc = modernDoc(`<P ALIGN="LEFT">${font('Futura', 20, 'Big one')}</P><P ALIGN="LEFT">${font('Futura', 10, 'small')}</P>`);
    const flow = await flowOf(doc, async () => ({ ascent: 0.8, descent: 0.2, width: (t) => t.length * 0.5 }), 1);
    expect(flow.map((w) => [w.o, w.l])).toEqual([[0, 3], [4, 3], [7, 5]]);
    expect(flow[2]!.h).toBeCloseTo(flow[0]!.h / 2);
    expect(flow[2]!.y).toBeGreaterThan(flow[0]!.h);
  });
});

describe('a project with old texts', () => {
  let h: TestHarness;
  let fake: FakeMixbook;
  const old = (id: number, text: string, over = {}) => textItem(id, '', { text: `<P ALIGN="LEFT">${font('Futura', 20, text)}</P>`, text_document: null, rel_width: 0.8, ...over });
  beforeEach(async () => {
    ({ h, fake } = await startTools());
    fake.projects.set(11, makeProject({ photos: [{ id: 21, width: 3, height: 2 }], pages: [page(-1, [old(1, 'DECEMBER'), old(2, 'Second'), photoItem(3, null)]), page(-2, [old(4, 'Back')])] }));
  });
  afterEach(() => h.close());

  it('shows them and can change them', async () => {
    const { contents } = parseToolResult(await h.callTool('mixbook_get_project', { project_id: 11 })) as any;
    expect(contents[0].texts.map((t: any) => t.text)).toEqual(['DECEMBER', 'Second']);
    expect((await h.callTool('mixbook_set_text', { project_id: 11, item_id: 4, text: 'New' })).isError).toBeFalsy();
    expect(readText(fake.projects.get(11)!.pages[1]!.content_items[0]!.text_document!.doc)).toBe('New');
  });
  it('sends the first one of a saved page in the new format, because Mixbook fails on it otherwise', async () => {
    expect(textOf(await h.callTool('mixbook_set_photo', { project_id: 11, item_id: 3, photo_id: 21 }))).not.toMatch(/failed/);
    const [first, second] = fake.calls.find((c) => c.method === 'PUT')!.body.project.pages[0].content_items;
    expect(first).toMatchObject({ id: 1, creator: { id: 1 }, text_document: { flow: [{ l: 8 }] } });
    expect(first).not.toHaveProperty('is_old_text');
    expect(second).toEqual({ id: 2, client_id: 't2', type: 'page_text_item' });
  });
  it('leaves one alone that its font cannot print', async () => {
    h.close();
    const fresh = await startTools();
    h = fresh.h;
    fresh.fake.projects.set(11, makeProject({ pages: [page(-1, [old(1, 'x'), old(2, '')])] }));
    const { McpToolError } = await import('@chrischall/mcp-utils');
    (fresh.client.fonts.metrics as any).mockRejectedValue(new McpToolError('cannot print'));
    const { contents } = parseToolResult(await h.callTool('mixbook_get_project', { project_id: 11 })) as any;
    expect(contents).toEqual([]);
  });
});
