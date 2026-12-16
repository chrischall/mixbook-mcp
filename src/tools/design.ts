import type { McpServer } from '@modelcontextprotocol/server';
import { confirmTokenParam, confirmWrite, minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { findPage, inOrder, pageName, replaceBody, type Asset, type Page, type Project } from '../book.js';
import { STICKER, applyLayout, artId, layoutsFor, newBackground, newSticker, pagesFor, photosOn, placeOf, readArtId, slotCount, textCount, textsOn, type Layout } from '../design.js';
import { designsOf, findProduct } from '../catalog.js';
import type { MixbookClient } from '../client.js';
import { outlineBook, wordsByPage } from '../outline.js';
import { toPng } from '../png.js';
import { bestCopy, drawPage } from '../render.js';
import { contactSheet } from '../sheet.js';
import { ADD, CONFIRMED, DESTROY, EDIT, READ, dataUrl, familyMeta, idArg, imageContent, pageArg, projectId, refuse, saveEdit } from './_shared.js';

const PER_SHEET = 12;
/** Pixels of the longer side of a page on a sheet. */
const SMALL = 300;

const artArg = z.string().regex(/^\d+-\d+x\d+$/);
const aPage = pageArg.describe('A page number, or a name from mixbook_get_project such as "front cover" or "January 2027 picture".');
const bothPages = z.boolean().default(false).describe('A layout for this page and the one facing it, such as a picture across both.');

/** The design a book is to be put in. Throws unless it fits. */
export async function themeFor(client: MixbookClient, project: Project, templateId: string) {
  // Mixbook answers a 20-page book for a calendar or a card.
  if (!project.pages.some((p) => p.position > 0)) {
    throw refuse('only a photo book can change its theme', 'Make a new project in the other design with mixbook_create_project and the same photos.');
  }
  const [{ group }, { templates }] = await Promise.all([findProduct(client, String(project.intended_product.id)), designsOf(client)]);
  const template = templates.find((t) => t.id === templateId);
  if (template?.productGroupId !== group) throw refuse(`there is no theme with template_id ${templateId} for this book`, `mixbook_search_themes with product_id ${project.intended_product.id} has the ids.`);
  return template!;
}

export function registerDesignTools(server: McpServer, client: MixbookClient): void {
  /** A layout on its pages, found by its id. */
  async function layoutsOn(project: Project, name: string, both: boolean): Promise<{ pages: Page[]; layouts: Layout[] }> {
    const page = findPage(project, name);
    const pages = pagesFor(project, page, both);
    const [layouts, covers] = await Promise.all([client.layouts(project), page.position === -1 ? client.layouts(project, true) : []]);
    return { pages, layouts: layoutsFor(pages, layouts, covers) };
  }
  async function look(project: Project, pages: Page[], layout: Layout) {
    await client.modernize(layout.pages);
    return applyLayout(project, pages, layout, (style, text) => client.fonts.metrics(style, text));
  }
  const picture = async (url: string) => dataUrl(await client.image(url));

  server.registerTool(
    'mixbook_change_theme',
    {
      description:
        'Put a photo book in another theme. Mixbook makes every page anew: photos and most words are kept, but it can change or drop a text, and layouts, ' +
        'stickers, backgrounds and empty photo slots of the old theme go. First look at it with mixbook_show_pages and the same template_id. ' +
        `mixbook_undo puts the old pages and theme back. Returns the pages whose words changed. ${CONFIRMED}`,
      inputSchema: z.object({ project_id: projectId, template_id: idArg.describe('From mixbook_search_themes, with the product_id of the book.'), confirmToken: confirmTokenParam }),
      annotations: DESTROY,
      _meta: familyMeta('change', { aliases: ['change photo book theme', 'different book design'] }),
    },
    async ({ project_id, template_id, confirmToken }, ctx) => {
      const project = await client.project(project_id);
      const { theme } = await themeFor(client, project, template_id);
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_change_theme',
        action: 'mixbook.project.change_theme',
        summary: `Make all ${project.pages.length} pages of "${project.name}" anew in the theme "${theme}"`,
        account: undefined,
        target: `${project_id}@${project.modified_at}`,
        payload: { project_id, template_id, theme, theme_now: project.template.name },
        confirmToken,
      });
      if (gate) return gate;
      const pages = await client.inTheme(project.id, Number(template_id));
      const photos = (list: Page[]) => new Set(list.flatMap((p) => p.content_items.flatMap((i) => i.photo?.id ?? [])));
      const kept = photos(pages);
      const lost = [...photos(project.pages)].filter((id) => !kept.has(id));
      if (lost.length) throw refuse(`that theme has no place for ${lost.length} of the photos on the pages`, 'Try another theme. Nothing was changed.');
      const undo_version = client.versions.add(project, project.pages, 'mixbook_change_theme');
      await client.saveProject(project.id, replaceBody(project, pages, Number(template_id)));
      const after = await client.project(project_id);
      const [old, now] = [wordsByPage(project), wordsByPage(after)];
      const texts_changed = inOrder(after.pages).map((p) => pageName(p.position)).flatMap((page) => {
        const [before = [], words = []] = [old.get(page), now.get(page)];
        return [...before].sort().join('\n') === [...words].sort().join('\n') ? [] : [{ page, before, now: words }];
      });
      return minifiedResult({ project_id, undo_version, theme: after.template.name, pages: after.pages.filter((p) => p.position > 0).length, photos_placed: photos(after.pages).size, texts_changed });
    },
  );

  server.registerTool(
    'mixbook_search_layouts',
    {
      description:
        `Find layouts for a page of a project, shown as it would look with its own photos and words: up to ${PER_SHEET} in one numbered picture. ` +
        'Pass a layout_id to mixbook_set_layout. The covers have designs of other themes too. Read-only.',
      inputSchema: z.object({
        project_id: projectId,
        page: aPage,
        both_pages: bothPages,
        photos: z.number().int().min(0).max(30).optional().describe('How many photo slots it has. Without it, as many as there are photos on the page.'),
        with_text: z.boolean().optional().describe('Only layouts with a text box, or only ones without.'),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(PER_SHEET).default(8),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['page layouts', 'photo collage layout', 'cover designs'] }),
    },
    async ({ project_id, page, both_pages, photos, with_text, offset, limit }) => {
      const project = await client.project(project_id);
      const { pages, layouts } = await layoutsOn(project, page, both_pages);
      const there = photosOn(project, pages).length;
      const wanted = photos ?? Math.max(there, 1);
      if (wanted < there) throw refuse(`there are ${there} photos on ${pages.length > 1 ? 'these pages' : 'this page'}, and a layout keeps them all`, `Ask for ${there} or more.`);
      const found = layouts.filter((l) => slotCount(l) === wanted && (with_text === undefined || textCount(l) > 0 === with_text));
      const looks = await Promise.all(found.map(async (layout) => ({ layout, ...(await look(project, pages, layout)) })));
      // First the ones that keep the words off the photos, and of those the ones with a box for each text.
      const roomy = (l: Layout) => Number(textCount(l) >= textsOn(pages).length);
      looks.sort((a, b) => a.onPhotos.length - b.onPhotos.length || roomy(b.layout) - roomy(a.layout));
      const shown = looks.slice(offset, offset + limit);
      const ratio = project.intended_product.effective_aspect_ratio;
      const drawn = await Promise.all(
        shown.map(async ({ lists, backgrounds }) => {
          const sides = await Promise.all(
            pages.map(async (p) => {
              const { svg } = await drawPage(project, { ...p, content_items: lists.get(p)!, background: backgrounds.get(p) ?? p.background }, { fonts: client.fonts, picture, pixels: SMALL });
              return dataUrl(await toPng(svg, SMALL));
            }),
          );
          if (sides.length === 1) return sides[0];
          const halves = sides.map((side, i) => `<image href="${side}" x="${i * ratio * SMALL}" width="${ratio * SMALL}" height="${SMALL}"/>`);
          return dataUrl(await toPng(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${2 * ratio * SMALL} ${SMALL}">${halves.join('')}</svg>`, 2 * SMALL));
        }),
      );
      const result = minifiedResult({
        project_id,
        page: pages.map((p) => pageName(p.position)).join(' and '),
        layouts: shown.map(({ layout: l, onPhotos }, i) => ({ picture: i + 1, layout_id: l.client_id, photo_slots: slotCount(l), texts: textCount(l), ...(onPhotos.length ? { words_on_photos: onPhotos } : {}) })),
        matches: found.length,
        ...(found.length ? {} : { other_numbers_of_photos: [...new Set(layouts.map(slotCount))].filter((n) => n >= there).sort((a, b) => a - b) }),
      });
      return shown.length ? { ...result, content: [...result.content, imageContent(await contactSheet(client.fonts, drawn, { wide: both_pages }))] } : result;
    },
  );

  server.registerTool(
    'mixbook_set_layout',
    {
      description:
        'Give a page another layout. Its photos go in the new slots and its words in the new text boxes; words that find no box move to free space near them, or stay where they were, and stickers stay. Colored boxes of the old layout go. ' +
        'The page gets the background of the layout if it has one. mixbook_undo puts the old arrangement back. Returns the page with its new item ids.',
      inputSchema: z.object({ project_id: projectId, page: aPage, layout_id: z.string().regex(/^[\w-]+$/).describe('From mixbook_search_layouts, for the same page.'), both_pages: bothPages }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['change page layout', 'rearrange page'] }),
    },
    async ({ project_id, page, layout_id, both_pages }) => {
      const project = await client.project(project_id);
      const { pages, layouts } = await layoutsOn(project, page, both_pages);
      const layout = layouts.find((l) => l.client_id === layout_id);
      if (!layout) throw refuse(`no layout ${layout_id} fits ${pages.map((p) => pageName(p.position)).join(' and ')}`, 'mixbook_search_layouts has the ids, for the same page and both_pages.');
      const { samples, onPhotos, ...edit } = await look(project, pages, layout);
      const undo_version = client.versions.add(project, pages, 'mixbook_set_layout');
      await saveEdit(client, project, edit);
      const contents = outlineBook(await client.project(project_id), pages.map((p) => p.position));
      return minifiedResult({ project_id, undo_version, contents, ...(samples.length ? { words_of_the_sample: samples, note: 'These words came with the layout and would print. Change or clear them with mixbook_set_text.' } : {}), ...(onPhotos.length ? { words_on_photos: onPhotos } : {}) });
    },
  );

  server.registerTool(
    'mixbook_search_art',
    {
      description: `Find stickers or backgrounds by a word, or without one those that go with the theme of a project: up to ${PER_SHEET} in one numbered picture. Read-only.`,
      inputSchema: z.object({
        project_id: projectId,
        kind: z.enum(['sticker', 'background']),
        query: z.string().min(1).optional().describe('One or two words, such as "beach" or "gold stars".'),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(PER_SHEET).default(PER_SHEET),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['stickers', 'page backgrounds', 'clip art'] }),
    },
    async ({ project_id, kind, query, offset, limit }) => {
      let found: { contents: Asset[]; count: number };
      if (query) {
        found = await client.call(kind === 'sticker' ? 'stickers' : 'backgrounds', { query: { q: query, offset, limit, project_id } });
      } else {
        const { template } = await client.project(project_id);
        const { contents } = await client.call<{ contents: Asset[] }>(kind === 'sticker' ? 'stickersOfTheme' : 'backgroundsOfTheme', { query: { theme_id: template.theme?.id ?? template.id } });
        found = { contents: contents.slice(offset, offset + limit), count: contents.length };
      }
      // Foil needs a product that is printed with it.
      const shown = found.contents.filter((a) => !a.is_foil);
      const result = minifiedResult({ [`${kind}s`]: shown.map((a, i) => ({ picture: i + 1, [`${kind}_id`]: artId(a) })), matches: found.count });
      if (!shown.length) return result;
      const loaded = await Promise.all(shown.map(async (a) => picture(bestCopy(a, 200)!).catch(() => undefined)));
      return { ...result, content: [...result.content, imageContent(await contactSheet(client.fonts, loaded))] };
    },
  );

  server.registerTool(
    'mixbook_add_sticker',
    {
      description: 'Put a sticker on a page, on top of what is there. Look at it with mixbook_show_pages, and take it off with mixbook_remove_sticker to place it differently.',
      inputSchema: z.object({
        project_id: projectId,
        page: aPage,
        sticker_id: artArg.describe('From mixbook_search_art.'),
        x: z.number().min(0).max(1).default(0.5).describe('Where its center is: 0 is the left edge of the page and 1 the right.'),
        y: z.number().min(0).max(1).default(0.5).describe('0 is the top edge and 1 the bottom.'),
        width: z.number().min(0.02).max(1.2).default(0.25).describe('As a part of the width of the page.'),
        rotation: z.number().min(-360).max(360).default(0).describe('Degrees, clockwise.'),
      }),
      annotations: ADD,
      _meta: familyMeta('change', { aliases: ['place sticker', 'add clip art'] }),
    },
    async ({ project_id, page, sticker_id, ...place }) => {
      const project = await client.project(project_id);
      const target = findPage(project, page);
      const sticker = newSticker(project, readArtId(sticker_id), place);
      await saveEdit(client, project, { lists: new Map([[target, [...target.content_items, sticker]]]) });
      const known = new Set(target.content_items.map((i) => i.id));
      const added = findPage(await client.project(project_id), page).content_items.find((i) => i.type === STICKER && !known.has(i.id));
      return minifiedResult({ project_id, page: pageName(target.position), item_id: added?.id, sticker_id, ...place });
    },
  );

  server.registerTool(
    'mixbook_remove_sticker',
    {
      description: 'Take one sticker off a page. Returns what mixbook_add_sticker needs to put it back.',
      inputSchema: z.object({ project_id: projectId, item_id: idArg.describe('The item_id of a sticker, from mixbook_get_project.') }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['delete sticker'] }),
    },
    async ({ project_id, item_id }) => {
      const project = await client.project(project_id);
      const isIt = (i: { id: number | null; sticker?: Asset | null }) => String(i.id) === item_id && Boolean(i.sticker);
      const page = project.pages.find((p) => p.content_items.some(isIt));
      if (!page) throw refuse(`this project has no sticker with item id ${item_id}`, 'mixbook_get_project lists them.');
      const item = page.content_items.find(isIt)!;
      await saveEdit(client, project, { lists: new Map([[page, page.content_items.filter((i) => i !== item)]]) });
      return minifiedResult({ project_id, removed: { page: pageName(page.position), sticker_id: artId(item.sticker!), ...placeOf(project, item) } });
    },
  );

  server.registerTool(
    'mixbook_set_background',
    {
      description: 'Give pages a background: a picture or a color. The spine goes with the front cover. Returns what each page had, so it can be put back.',
      inputSchema: z
        .object({
          project_id: projectId,
          pages: z.array(pageArg).min(1).max(400).describe('Page numbers, or names from mixbook_get_project.'),
          background_id: artArg.optional().describe('From mixbook_search_art.'),
          color: z.string().regex(/^#[\da-f]{6}$/i).optional().describe('Such as #f5f0e6, instead of a picture.'),
          opacity: z.number().min(0).max(1).default(1).describe('Of the picture. Less than 1 lets the color under it through.'),
        })
        .refine((a) => (a.background_id === undefined) !== (a.color === undefined), 'Give either background_id or color.'),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['change page color', 'page background'] }),
    },
    async ({ project_id, pages, background_id, color, opacity }) => {
      const project = await client.project(project_id);
      const targets = new Set(pages.map((name) => findPage(project, name)));
      const spine = project.pages.find((p) => p.position === -3 && p.background);
      if (spine && [...targets].some((p) => p.position === -1)) targets.add(spine);
      // The editor turns a picture around on every left page and the spine, so that facing pages meet.
      const turned = ({ position }: Page) => position === -3 || (position > 0 && position % 2 === 0);
      const backgrounds = new Map([...targets].map((p) => [p, newBackground(project, p, background_id ? { picture: readArtId(background_id), alpha: opacity, flipped: turned(p) } : { color: parseInt(color!.slice(1), 16) })]));
      await saveEdit(client, project, { backgrounds });
      const had = ({ background: b }: Page) =>
        b?.background ? { background_id: artId(b.background), ...(b.background_alpha === 1 ? {} : { opacity: b.background_alpha }) } : { color: `#${(b?.style?.fill_color ?? 0xffffff).toString(16).padStart(6, '0')}` };
      return minifiedResult({ project_id, changed: [...targets].map((p) => ({ page: pageName(p.position), previous: had(p) })) });
    },
  );
}
