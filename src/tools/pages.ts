import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { confirmTokenParam, confirmWrite, mapWithConcurrency, minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { MOST_PHOTOS, arrangePages, type ArrangedPage } from '../arrange.js';
import { findItem, otherHalf, pageName, placePhoto, replaceBody, type Item, type Page, type Project } from '../book.js';
import type { MixbookClient } from '../client.js';
import { describePhoto, findAlike, usesOf } from '../duplicates.js';
import { outlineBook } from '../outline.js';
import { toPng } from '../png.js';
import { bestCopy, drawPage } from '../render.js';
import { contactSheet } from '../sheet.js';
import { asNew, describeVersion } from '../versions.js';
import { CONFIRMED, DESTROY, EDIT, READ, dataUrl, familyMeta, focusArgs, focusOf, idArg, imageContent, pageArg, projectId, refuse, saveEdit, withPhotos } from './_shared.js';

// Tools that work on many pages or photos of a project at once, and the one that takes it back.

const MOST_PAGES = 40;
const PER_SHEET = 8;
/** Pixels of the longer side of a page, large enough to see a face. */
const PAGE_PIXELS = 360;
/** Pages drawn at once. Each loads its photos. */
const AT_ONCE = 4;
const MOST_ALIKE = 24;

export function registerPageTools(server: McpServer, client: MixbookClient): void {
  const picture = async (url: string) => dataUrl(await client.image(url));
  const sheetsOf = async (pictures: Array<string | undefined>) => {
    const starts = Array.from({ length: Math.ceil(pictures.length / PER_SHEET) }, (_, i) => i * PER_SHEET);
    return Promise.all(starts.map(async (at) => imageContent(await contactSheet(client.fonts, pictures.slice(at, at + PER_SHEET), { size: PAGE_PIXELS, first: at + 1 }))));
  };
  const drawn = (project: Project, pages: ArrangedPage[]) =>
    mapWithConcurrency(pages, AT_ONCE, async ({ page, items }) => {
      const { svg } = await drawPage(project, { ...page, content_items: items }, { fonts: client.fonts, picture, pixels: PAGE_PIXELS });
      return dataUrl(await toPng(svg, PAGE_PIXELS));
    });

  server.registerTool(
    'mixbook_arrange_pages',
    {
      description:
        `Set which photos are on which pages, in your order, and lay them out: whole, never cropped, as large as they fit, with a caption above them. Up to ${MOST_PAGES} pages in one save. ` +
        'It replaces the photos and texts of those pages; backgrounds and stickers stay, stickers under the photos. Photos that are left off stay in the project and are named. ' +
        `Look at the numbered pictures of the pages before the user approves them. mixbook_undo puts the old pages back. ${CONFIRMED}`,
      inputSchema: z.object({
        project_id: projectId,
        pages: z
          .array(
            z.object({
              page: pageArg,
              photo_ids: z.array(idArg).min(1).max(MOST_PHOTOS).describe('In reading order. Photos of this project, from mixbook_get_project.'),
              caption: z.string().max(500).optional().describe('Left out, the words of the page stay, as its caption. Empty for none.'),
            }),
          )
          .min(1)
          .max(MOST_PAGES),
        preview: z.boolean().default(false).describe('Only return the pictures. Nothing is saved and nothing is asked.'),
        confirmToken: confirmTokenParam,
      }),
      annotations: DESTROY,
      _meta: familyMeta('change', { aliases: ['rearrange photo book', 'photos in date order', 'move photos between pages'] }),
    },
    async ({ project_id, pages, preview, confirmToken }, ctx) => {
      const project = await client.project(project_id);
      const arranged = await arrangePages(project, pages, (style, text) => client.fonts.metrics(style, text));
      const lists = new Map<Page, Item[]>(arranged.map(({ page, items }) => [page, items]));
      const [before, after] = [usesOf(project), usesOf({ ...project, pages: project.pages.map((p) => ({ ...p, content_items: lists.get(p) ?? p.content_items })) })];
      const off = [...before.keys()].filter((id) => !after.has(id));
      const twice = [...after].filter(([, uses]) => uses.length > 1).map(([id]) => id);
      const plan = {
        pages: arranged.map(({ page, photos, caption }, i) => ({ picture: i + 1, page: pageName(page.position), photo_ids: photos.map((p) => p.id), caption })),
        ...(off.length ? { photos_taken_off: off } : {}),
        ...(twice.length ? { photos_on_more_than_one_page: twice } : {}),
      };
      if (preview) {
        const result = minifiedResult({ project_id, saved: false, ...plan });
        return { ...result, content: [...result.content, ...(await sheetsOf(await drawn(project, arranged)))] };
      }
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_arrange_pages',
        action: 'mixbook.project.arrange_pages',
        summary: `Replace the photos and texts of ${arranged.length} page(s) of "${project.name}"`,
        account: undefined,
        target: `${project_id}@${project.modified_at}`,
        payload: { project_id, ...plan },
        confirmToken,
      });
      // A client that asks the user itself shows no pictures; that is what `preview` is for.
      if (gate) {
        const { content, isError } = gate as CallToolResult;
        return content && !isError ? { ...gate, content: [...content, ...(await sheetsOf(await drawn(project, arranged)))] } : gate;
      }
      const undo_version = client.versions.add(project, [...lists.keys()], 'mixbook_arrange_pages');
      await saveEdit(client, project, { lists });
      const contents = outlineBook(await client.project(project_id), arranged.map(({ page }) => page.position));
      return minifiedResult({ project_id, undo_version, ...(off.length ? { photos_taken_off: off } : {}), contents });
    },
  );

  server.registerTool(
    'mixbook_set_photos',
    {
      description:
        'Put photos in many photo slots of a project in one save, each cropped to fill its slot around the point you give. The same photo_id as before only moves its crop. ' +
        'Photos that are not in the project yet are added to it. Returns the previous photos, and mixbook_undo puts them back with their crops.',
      inputSchema: z.object({
        project_id: projectId,
        photos: z.array(z.object({ item_id: idArg.describe('The item_id of a photo slot, from mixbook_get_project.'), photo_id: idArg.describe('A photo on the account.'), ...focusArgs })).min(1).max(200),
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['swap several photos', 'move the crop of a photo'] }),
    },
    async ({ project_id, photos: wanted }) => {
      const before = await client.project(project_id);
      wanted.forEach(({ item_id }, i) => {
        findItem(before, item_id, 'photo');
        if (wanted.findIndex((w) => w.item_id === item_id) < i) throw refuse(`item ${item_id} is in the list twice`, 'Give each slot once. Nothing was changed.');
      });
      const { project, photos } = await withPhotos(client, before, wanted.map((w) => w.photo_id));
      const changes = new Map<Item, object>();
      const touched = new Set<Page>();
      const changed = wanted.map((w, i) => {
        const { page, item } = findItem(project, w.item_id, 'photo');
        const halves = placePhoto(project, item, photos[i]!, focusOf(w));
        for (const [half, change] of halves) changes.set(half, change);
        for (const p of project.pages) if (p.content_items.some((other) => halves.has(other))) touched.add(p);
        return { page: pageName(page.position), item_id: w.item_id, photo_id: photos[i]!.id, previous_photo_id: item.photo?.id ?? null };
      });
      const undo_version = client.versions.add(project, [...touched], 'mixbook_set_photos');
      await saveEdit(client, project, { changes });
      return minifiedResult({ project_id, undo_version, changed });
    },
  );

  server.registerTool(
    'mixbook_undo',
    {
      description:
        'Put pages back as they were before mixbook_arrange_pages, mixbook_set_photos, mixbook_set_layout, mixbook_change_theme, mixbook_autofill or mixbook_undo changed them. ' +
        'After mixbook_autofill or mixbook_change_theme, pages added since are removed; the preview names them. ' +
        'mixbook_get_project lists the versions that are kept, the last ten of each project. Everything done to those pages since is lost, but this can be undone too. ' +
        `Other pages stay as they are, and the items get new ids. ${CONFIRMED}`,
      inputSchema: z.object({
        project_id: projectId,
        version_id: idArg.optional().describe('The undo_version that a tool returned. Without it, the newest.'),
        confirmToken: confirmTokenParam,
      }),
      annotations: DESTROY,
      _meta: familyMeta('change', { aliases: ['restore old pages', 'revert my photo book'] }),
    },
    async ({ project_id, version_id, confirmToken }, ctx) => {
      const project = await client.project(project_id);
      const versions = client.versions.list(project.id);
      const version = version_id ? versions.find((v) => String(v.id) === version_id) : versions.at(-1);
      if (!version) {
        throw versions.length
          ? refuse(`there is no version ${version_id} of this project`, `There are ${versions.map((v) => v.id).join(', ')}.`)
          : refuse('there is nothing to undo in this project', 'Only changes made with the tools of this server are kept.');
      }
      const needed = [...new Set(version.pages.flatMap((p) => p.content_items.flatMap((i) => i.photo?.id ?? [])))];
      const missing = needed.filter((id) => !project.photos.some((p) => p.id === id));
      const { before, pages } = describeVersion(version);
      const positions = version.pages.map((p) => p.position);
      // Such as those of mixbook_place_photos. Left there, they would hold photos twice and can cost extra.
      const isAdded = (p: Page) => version.whole && !positions.includes(p.position);
      const removed = project.pages.filter(isAdded).map((p) => pageName(p.position));
      const pages_removed = removed.length ? { pages_removed: removed } : {};
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_undo',
        action: 'mixbook.project.undo',
        summary: `Put ${pages.length} page(s) of "${project.name}" back as they were before ${before}${removed.length ? `, and remove ${removed.length} page(s) added since` : ''}`,
        account: undefined,
        target: `${project_id}@${project.modified_at}`,
        payload: { project_id, ...describeVersion(version), ...pages_removed, ...(missing.length ? { photos_to_add_first: missing } : {}) },
        confirmToken,
      });
      if (gate) return gate;
      const { project: ready } = await withPhotos(client, project, needed.map(String), 'It was deleted, so those pages cannot be put back. No page was changed.');
      const undo_version = client.versions.add(ready, ready.pages.filter((p) => isAdded(p) || positions.includes(p.position)), 'mixbook_undo');
      // No calendar is unfinished here: the change that is undone was a save, which finished it.
      // A page that a save leaves out is deleted.
      await client.saveProject(ready.id, replaceBody({ ...ready, pages: ready.pages.filter((p) => !isAdded(p)) }, asNew(version.pages), version.template));
      return minifiedResult({ project_id, undo_version, ...pages_removed, contents: outlineBook(await client.project(project_id), positions) });
    },
  );

  server.registerTool(
    'mixbook_find_duplicates',
    {
      description:
        `Find photos of a project that are copies or nearly the same picture, or were taken within seconds of one another, with the pages they are on, and numbered pictures of the first ${MOST_ALIKE} to compare. ` +
        'Also lists photos that are used more than once. Photos of one moment can differ, so look at them and let the user choose. Read-only.',
      inputSchema: z.object({
        project_id: projectId,
        within_seconds: z.number().int().min(0).max(3600).default(10).describe('How close in time counts as the same moment. 0 looks only for pictures that are nearly the same.'),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['duplicate photos', 'dedupe my photo book'] }),
    },
    async ({ project_id, within_seconds }) => {
      const project = await client.project(project_id);
      const uses = usesOf(project);
      const alike = findAlike(project.photos, within_seconds);
      const all = alike.flatMap((g) => g.photos);
      const shown = all.slice(0, MOST_ALIKE);
      let number = 0;
      const groups = alike.map((g) => ({
        why: g.samePicture ? 'nearly the same picture' : `taken within ${within_seconds} seconds`,
        photos: g.photos.map((p) => (++number <= shown.length ? { picture: number, ...describePhoto(p, uses) } : describePhoto(p, uses))),
      }));
      const used_more_than_once = [...uses].filter(([, on]) => on.length > 1).map(([photo_id, on]) => ({ photo_id, pages: on.flat() }));
      const result = minifiedResult({ project_id, groups, used_more_than_once });
      const loaded = await mapWithConcurrency(shown, AT_ONCE, async (p) => {
        const url = bestCopy(p, PAGE_PIXELS);
        return url ? picture(url).catch(() => undefined) : undefined;
      });
      return { ...result, content: [...result.content, ...(await sheetsOf(loaded))] };
    },
  );
}
