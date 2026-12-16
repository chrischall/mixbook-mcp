import type { McpServer } from '@modelcontextprotocol/server';
import { confirmTokenParam, confirmWrite, minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { extraPages, fillEmptySlots, findItem, findPage, insidePages, pageName, photoSlots, placePhoto, replaceBody, unplacedPhotos, type Item, type Page, type Photo, type Project } from '../book.js';
import { designsOf, findProduct } from '../catalog.js';
import type { MixbookClient } from '../client.js';
import { describePhoto, usesOf } from '../duplicates.js';
import { outlineBook } from '../outline.js';
import { toPng } from '../png.js';
import { drawPage } from '../render.js';
import { fitText, readStyle, readText, tidyText } from '../text.js';
import { describeVersion } from '../versions.js';
import { themeFor } from './design.js';
import { ADD, CONFIRMED, DESTROY, EDIT, READ, dataUrl, familyMeta, focusArgs, focusOf, idArg, imageContent, pageArg, pictures, projectId, refuse, saveEdit, usd, withPhoto } from './_shared.js';

interface ListedProject {
  id: number;
  name: string;
  coverUrl: string | null;
  baseType: string;
  createdAt: string;
  modifiedAt: string;
  isArchived: boolean;
  isOrdered: boolean;
  projectPhotosCount: number;
}

const describe = (p: ListedProject) => ({
  project_id: p.id,
  name: p.name,
  type: p.baseType.toLowerCase(),
  photos: p.projectPhotosCount,
  modified: p.modifiedAt,
  ...(p.isArchived ? { archived: true } : {}),
  ...(p.isOrdered ? { ordered: true } : {}),
});

/** "March 2027", as Mixbook takes it. */
const monthName = (month: string): string => new Date(month).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const photoIds = z.array(idArg).max(500);

const placed = (project: Project): number => photoSlots(project).filter((s) => s.photo).length;
function counts(project: Project) {
  const waiting = unplacedPhotos(project).length;
  return {
    pages: insidePages(project).length,
    photo_slots: photoSlots(project).length,
    photos_placed: placed(project),
    ...(waiting ? { photos_not_placed: waiting } : {}),
  };
}

/** Longer side of a page picture, in pixels. */
const PAGE_PIXELS = 800;
const MOST_PAGES = 4;

/** Save changed and added pages, and read back what was saved. */
async function save(client: MixbookClient, project: Project, changes: Map<Item, object>, added?: Page[]): Promise<Project> {
  await saveEdit(client, project, { changes, added });
  return client.project(String(project.id));
}

/** Where waiting photos would go: the empty slots, then new pages of a book, with what those pages cost. */
async function planPhotos(client: MixbookClient, project: Project, waiting: Photo[], addPages: boolean) {
  const { changes, left } = fillEmptySlots(project, waiting);
  if (!addPages || left.length === 0) return { changes, added: [] as Page[], above: 0, moreCents: 0, sumCents: 0 };
  const { pages } = await findProduct(client, String(project.intended_product.id));
  if (!pages) throw refuse('only a photo book can have pages added', `Its empty slots take ${waiting.length - left.length} of the ${waiting.length} photos. Nothing was placed.`);
  const { added } = extraPages(project, left, pages.max);
  const inside = insidePages(project).length;
  const aboveIncluded = (count: number) => Math.max(0, count - pages.included);
  const above = aboveIncluded(inside + added.length);
  return { changes, added, above, moreCents: (above - aboveIncluded(inside)) * pages.extraCents, sumCents: above * pages.extraCents };
}

/** Lay the project's photos out on its pages, and read back what was saved. */
async function autofill(client: MixbookClient, project: Project): Promise<Project> {
  await client.saveProject(project.id, replaceBody(project, await client.layOut(project.id)));
  return client.project(String(project.id));
}

export function registerProjectTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_list_projects',
    {
      description: 'List the books and other projects on the Mixbook account, newest change first. Read-only.',
      inputSchema: z.object({ filter: z.enum(['all', 'orderable', 'ordered', 'archived']).default('all') }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['my photo books', 'mixbook projects'] }),
    },
    async ({ filter }) => {
      const { myProjects } = await client.query<{ myProjects: ListedProject[] }>('projects', { filter: filter.toUpperCase(), order: 'MODIFIED_AT' });
      return minifiedResult({ projects: myProjects.map(describe) });
    },
  );

  server.registerTool(
    'mixbook_get_project',
    {
      description:
        'Show one project: a picture of its front cover as Mixbook drew it, its photos with when and where they were taken, and the texts and photo slots of every page with the item ids that ' +
        'mixbook_set_text and mixbook_set_photo need. undo lists the old versions mixbook_undo can put back. Mixbook redraws the cover some seconds after a change. To see the pages, use mixbook_show_pages. Read-only.',
      inputSchema: z.object({ project_id: projectId }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['show my photo book', 'book pages'] }),
    },
    async ({ project_id }) => {
      const [project, { project: listed }] = await Promise.all([
        client.project(project_id),
        client.query<{ project: ListedProject | null }>('project', { id: project_id }),
      ]);
      const uses = usesOf(project);
      const versions = client.versions.list(project.id).map(describeVersion);
      const result = minifiedResult({
        project_id: project.id,
        name: project.name,
        product: project.intended_product.descriptive_name ?? project.intended_product.marketing_name,
        product_id: project.intended_product.id,
        theme: project.template.name,
        ...counts(project),
        photo_ids: project.photos.map((p) => p.id),
        photos: project.photos.map((p) => describePhoto(p, uses)),
        ...(versions.length ? { undo: versions } : {}),
        contents: outlineBook(project),
      });
      return { ...result, content: [...result.content, ...(await pictures(client, [listed?.coverUrl]))] };
    },
  );

  server.registerTool(
    'mixbook_show_pages',
    {
      description:
        `Show pictures of up to ${MOST_PAGES} pages of a project as they are now. They are drawn here, the way Mixbook's editor draws them; ` +
        'Mixbook itself only has a picture of the front cover. An empty photo slot is gray and does not print. not_drawn names anything left out. With template_id, a book is shown as it would be after mixbook_change_theme. Read-only.',
      inputSchema: z.object({
        project_id: projectId,
        template_id: idArg.optional().describe('Another theme to show a book in, from mixbook_search_themes. Nothing is saved.'),
        pages: z.array(pageArg).min(1).max(MOST_PAGES).describe('Page numbers, or names from mixbook_get_project such as "front cover", "back cover" or "January 2027 days".'),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['preview my photo book', 'see book pages'] }),
    },
    async ({ project_id, pages, template_id }) => {
      let project = await client.project(project_id);
      if (template_id) {
        await themeFor(client, project, template_id);
        project = { ...project, pages: await client.inTheme(project.id, Number(template_id)) };
      }
      const found = pages.map((name) => findPage(project, name));
      const { effective_aspect_ratio: ratio } = project.intended_product;
      const pixels = PAGE_PIXELS / Math.max(ratio, 1 / ratio);
      const drawn = await Promise.all(
        found.map(async (page) => {
          const { svg, missing } = await drawPage(project, page, { fonts: client.fonts, picture: async (url) => dataUrl(await client.image(url)), pixels });
          return { page: pageName(page.position), missing, png: await toPng(svg, PAGE_PIXELS) };
        }),
      );
      const result = minifiedResult({ project_id, pages: drawn.map(({ page, missing }) => ({ page, ...(missing.length ? { not_drawn: missing } : {}) })) });
      return { ...result, content: [...result.content, ...drawn.map(({ png }) => imageContent(png))] };
    },
  );

  server.registerTool(
    'mixbook_create_project',
    {
      description:
        'Start a photo book, calendar, card, label or wall print on the Mixbook account from a product and a design, and place photos already on the account in it. ' +
        'Nothing is ordered. Then use mixbook_show_pages to see it, and mixbook_get_project and mixbook_set_text to change its texts.',
      inputSchema: z.object({
        product_id: idArg.describe('From mixbook_list_products.'),
        template_id: idArg.describe('From mixbook_search_themes, for the same product_id.'),
        title: z.string().min(1).max(100).describe('The project name. The text on the cover is set with mixbook_set_text.'),
        photo_ids: photoIds.default([]).describe('From mixbook_upload_photos or mixbook_list_photos.'),
        starting_month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe('Calendars only: the first month, such as 2027-03. Without it Mixbook chooses. It cannot be changed later, so ask the user.'),
        place_photos: z.boolean().default(true).describe('Lay the photos out: Mixbook does it for a book, and for anything else they go in the slots in order. False leaves every slot empty.'),
      }),
      annotations: ADD,
      _meta: familyMeta('change', { aliases: ['make a photo book', 'new photo book', 'make a calendar', 'make a holiday card', 'make a canvas print'] }),
    },
    async ({ product_id, template_id, title, photo_ids, starting_month, place_photos }) => {
      const [product, { categories, templates }] = await Promise.all([findProduct(client, product_id), designsOf(client)]);
      const template = templates.find((t) => t.id === template_id);
      if (!template) throw refuse(`there is no design with template_id ${template_id}`, 'mixbook_search_themes has the ids.');
      if (template.productGroupId !== product.group) {
        throw refuse(`"${template.theme}" (${template_id}) does not fit the ${product.name}`, 'Search again with mixbook_search_themes and this product_id.');
      }
      if (starting_month && product.type !== 'calendar') throw refuse('only a calendar has a starting_month', 'Leave it out. Nothing was made.');
      const { project: made } = await client.mutate<{ project: ListedProject }>(
        'createProject',
        {
          productId: Number(product_id),
          templateId: Number(template_id),
          tagGroupId: Number(categories(product.type).find((c) => template.tagGroupIds.includes(c.id))?.id ?? template.tagGroupIds[0]),
          origin: 'app',
          photoIds: photo_ids,
          quantity: 1,
          title,
          ...(starting_month ? { startingMonthYear: monthName(starting_month) } : {}),
        },
        'create the project',
        'Check that every photo_id is in mixbook_list_photos.',
      );
      let project: Project;
      try {
        project = await client.project(String(made.id));
        const photos = place_photos ? project.photos : [];
        // Mixbook's own layout is for books; it answers an error for anything else.
        if (product.type === 'book' && photos.length > 0) project = await autofill(client, project);
        // A new calendar is not finished until it is saved once, with or without photos.
        else if (product.type === 'calendar' || photos.length > 0) project = await save(client, project, fillEmptySlots(project, photos).changes);
      } catch (err) {
        // The project exists, so its id must not be lost with the error.
        throw refuse(`the project was made (${made.id}), but not finished: ${(err as Error).message}`, 'Do not create it again. mixbook_place_photos places the photos, and the next change to a calendar finishes its days.');
      }
      return minifiedResult({ project_id: made.id, name: project.name, product: product.name, theme: template.theme, ...counts(project) });
    },
  );

  server.registerTool(
    'mixbook_add_photos',
    {
      description: 'Add photos that are on the account to a project, so that mixbook_place_photos or mixbook_set_photo can place them. This does not place them.',
      inputSchema: z.object({ project_id: projectId, photo_ids: photoIds.min(1) }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['add photos to book'] }),
    },
    async ({ project_id, photo_ids }) => {
      await client.call('addPhotos', { id: project_id, body: { photo_ids: photo_ids.map(Number) } });
      const { photos } = await client.project(project_id);
      const missing = photo_ids.filter((id) => !photos.some((p) => String(p.id) === id));
      return minifiedResult({ project_id, photos_in_project: photos.length, ...(missing.length ? { not_added: missing } : {}) });
    },
  );

  server.registerTool(
    'mixbook_autofill',
    {
      description:
        'Have Mixbook lay out the photos of a book that has none on its pages yet. This also resets its texts to those of the design, and ' +
        `gives every item a new id. For a book that has photos on its pages, or anything that is not a book, use mixbook_place_photos. ${CONFIRMED}`,
      inputSchema: z.object({ project_id: projectId, confirmToken: confirmTokenParam }),
      annotations: DESTROY,
      _meta: familyMeta('change', { aliases: ['lay out photos'] }),
    },
    async ({ project_id, confirmToken }, ctx) => {
      const project = await client.project(project_id);
      if (!project.pages.some((p) => p.position > 0)) throw refuse('Mixbook lays out only photo books', 'Use mixbook_place_photos.');
      if (project.photos.length === 0) throw refuse('this project has no photos to lay out', 'Add some with mixbook_add_photos.');
      // Mixbook lays out only the photos that are not placed yet, and drops the ones that are.
      if (placed(project) > 0) {
        throw refuse('this project already has photos on its pages, and laying it out again would remove them', 'Use mixbook_place_photos to place the rest, or mixbook_set_photo to change one.');
      }
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_autofill',
        action: 'mixbook.project.autofill',
        summary: `Lay out "${project.name}" with its ${project.photos.length} photos and reset its texts`,
        account: undefined,
        target: `${project_id}@${project.modified_at}`,
        payload: { project_id, photos: project.photos.length },
        confirmToken,
      });
      if (gate) return gate;
      const undo_version = client.versions.add(project, project.pages, 'mixbook_autofill');
      return minifiedResult({ project_id, undo_version, ...counts(await autofill(client, project)) });
    },
  );

  server.registerTool(
    'mixbook_place_photos',
    {
      description:
        'Put the photos of a project that are on no page yet into its empty slots, in their order, and change nothing else. With add_pages, a book also gets ' +
        'new pages at the end for the rest, in twos, in the style of its own pages. Pages can be removed only on mixbook.com. ' +
        `Pages above the included number cost extra, and only those need a confirmation. ${CONFIRMED}`,
      inputSchema: z.object({
        project_id: projectId,
        photo_ids: photoIds.default([]).describe('Photos on the account to add to the project first.'),
        add_pages: z.boolean().default(false),
        confirmToken: confirmTokenParam,
      }),
      annotations: ADD,
      _meta: familyMeta('change', { aliases: ['add photos to my book pages', 'fill empty slots'] }),
    },
    async ({ project_id, photo_ids, add_pages, confirmToken }, ctx) => {
      let project = await client.project(project_id);
      const inProject = (id: string) => project.photos.some((p) => String(p.id) === id);
      const fresh = [...new Set(photo_ids)].filter((id) => !inProject(id));
      // Planned before anything is added, so that asking changes nothing. How many pages it takes depends on the
      // number of photos and not on their shape, so a photo that is not in the project yet can have any.
      const expected = [...unplacedPhotos(project), ...fresh.map((id) => ({ id: Number(id), width: 1, height: 1 }))];
      const { added: pagesToAdd, moreCents } = await planPhotos(client, project, expected, add_pages);
      if (moreCents > 0) {
        const gate = await confirmWrite(ctx, {
          tool: 'mixbook_place_photos',
          action: 'mixbook.project.add_pages',
          summary: `Add ${pagesToAdd.length} pages to "${project.name}" for photos that have no slot, which adds $${usd(moreCents).toFixed(2)} to the price of each copy`,
          account: undefined,
          target: `${project_id}@${project.modified_at}`,
          payload: { project_id, photos_to_place: expected.length, pages_to_add: pagesToAdd.length, extra_usd_per_copy: usd(moreCents), ...(fresh.length ? { photos_to_add_first: fresh } : {}) },
          confirmToken,
        });
        if (gate) return gate;
      }
      if (fresh.length) {
        await client.call('addPhotos', { id: project_id, body: { photo_ids: fresh.map(Number) } });
        project = await client.project(project_id);
      }
      const unknown = fresh.filter((id) => !inProject(id));
      if (unknown.length) throw refuse(`these photos are not on this account: ${unknown.join(', ')}`, 'mixbook_list_photos has the ids. Nothing was placed.');
      const waiting = unplacedPhotos(project);
      if (waiting.length === 0) throw refuse('every photo of this project is on a page already', 'Give photo_ids of other photos, or use mixbook_set_photo to change one.');
      const { changes, added, above, sumCents } = await planPhotos(client, project, waiting, add_pages);
      if (changes.size + added.length === 0) {
        throw refuse('this project has no empty photo slot', 'A book can get more pages with add_pages; otherwise use mixbook_set_photo to change a photo.');
      }
      const before = placed(project);
      const after = await save(client, project, changes, added);
      return minifiedResult({
        project_id,
        placed_now: placed(after) - before,
        ...(added.length ? { pages_added: added.length, pages_above_included: above, extra_pages_usd: usd(sumCents) } : {}),
        ...counts(after),
      });
    },
  );

  server.registerTool(
    'mixbook_set_text',
    {
      description:
        'Change one text in a project, such as the title on the cover. It keeps the font, color and alignment, and is made smaller if it ' +
        'would not fit its box. Returns the previous text, so it can be put back.',
      inputSchema: z.object({
        project_id: projectId,
        item_id: idArg.describe('The item_id of a text, from mixbook_get_project.'),
        text: z.string().max(5000).describe('Plain text; a line break starts a new line. Empty clears it.'),
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['change book title', 'edit caption'] }),
    },
    async ({ project_id, item_id, text }) => {
      const project = await client.project(project_id);
      const { page, item } = findItem(project, item_id, 'text');
      const before = item.text_document!.doc;
      const style = readStyle(before);
      const typed = tidyText(text);
      const fitted = fitText(typed, style, await client.fonts.metrics(style, typed), { width: item.rel_width, height: item.rel_height });
      await saveEdit(client, project, { changes: new Map([[item, { text_document: fitted.document }]]) });
      return minifiedResult({
        project_id,
        page: pageName(page.position),
        item_id,
        text: typed,
        previous_text: readText(before),
        size: fitted.size,
        ...(fitted.size < style.size ? { note: `Made smaller to fit: ${fitted.size} points instead of ${style.size}.` } : {}),
      });
    },
  );

  server.registerTool(
    'mixbook_set_photo',
    {
      description:
        'Put a photo in one photo slot of a project, cropped to fill it, around its middle or another point. For several, mixbook_set_photos is one save. A photo that is not in the project yet is added to it. ' +
        'Returns the previous photo, so it can be put back.',
      inputSchema: z.object({
        project_id: projectId,
        item_id: idArg.describe('The item_id of a photo slot, from mixbook_get_project.'),
        photo_id: idArg.describe('A photo on the account.'),
        ...focusArgs,
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['swap photo', 'change cover photo'] }),
    },
    async ({ project_id, item_id, photo_id, ...focus }) => {
      const before = await client.project(project_id);
      findItem(before, item_id, 'photo');
      const { project, photo } = await withPhoto(client, before, photo_id);
      const { page, item } = findItem(project, item_id, 'photo');
      await saveEdit(client, project, { changes: placePhoto(project, item, photo, focusOf(focus)) });
      return minifiedResult({ project_id, page: pageName(page.position), item_id, photo_id: photo.id, previous_photo_id: item.photo?.id ?? null });
    },
  );

  server.registerTool(
    'mixbook_rename_project',
    {
      description: 'Rename a project. This is its name in the account, not the text on its cover. Returns the previous name.',
      inputSchema: z.object({ project_id: projectId, name: z.string().min(1).max(100) }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['rename photo book'] }),
    },
    async ({ project_id, name }) => {
      const before = await client.project(project_id);
      await client.call('renameProject', { query: { pid: project_id, name } });
      return minifiedResult({ project_id, name, previous_name: before.name });
    },
  );

  server.registerTool(
    'mixbook_archive_project',
    {
      description: 'Put a project away in the archive. mixbook_restore_project brings it back. This server cannot delete a project.',
      inputSchema: z.object({ project_id: projectId }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['delete photo book', 'remove project'] }),
    },
    async ({ project_id }) => {
      await client.mutate('archiveProject', { projectId: Number(project_id) }, 'archive the project', 'mixbook_list_projects has the ids.');
      return minifiedResult({ project_id, archived: true });
    },
  );

  server.registerTool(
    'mixbook_restore_project',
    {
      description: 'Bring a project back from the archive.',
      inputSchema: z.object({ project_id: projectId }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['unarchive photo book'] }),
    },
    async ({ project_id }) => {
      await client.mutate(
        'restoreProject',
        { projectId: Number(project_id) },
        'restore the project',
        'mixbook_list_projects with filter "archived" has the ids. A project deleted on mixbook.com cannot be restored.',
      );
      return minifiedResult({ project_id, archived: false });
    },
  );
}
