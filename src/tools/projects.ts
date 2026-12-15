import type { McpServer } from '@modelcontextprotocol/server';
import { confirmTokenParam, confirmWrite, minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { autofillBody, editItemBody, fillSlot, findItem, outlineBook, pageName, photoSlots, type Project } from '../book.js';
import { bookName, bookThemes, books } from '../catalog.js';
import type { MixbookClient } from '../client.js';
import { fitText, readStyle, readText, tidyText } from '../text.js';
import { ADD, CONFIRMED, DESTROY, EDIT, READ, familyMeta, idArg, pictures, refuse } from './_shared.js';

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

const projectId = idArg.describe('The project_id from mixbook_list_projects or mixbook_create_book.');
const photoIds = z.array(idArg).max(500);

const placed = (project: Project): number => photoSlots(project).filter((s) => s.photo).length;
const counts = (project: Project) => ({
  pages: project.pages.filter((p) => p.position > 0).length,
  photo_slots: photoSlots(project).length,
  photos_placed: placed(project),
});

/** Lay the project's photos out on its pages, and read back what was saved. */
async function autofill(client: MixbookClient, project: Project): Promise<Project> {
  await client.saveProject(project.id, autofillBody(project, await client.layOut(project.id)));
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
        'Show one project: a picture of its front cover, and the texts and photo slots of every page with the item ids that ' +
        'mixbook_set_text and mixbook_set_photo need. Mixbook only draws the front cover, and takes some seconds to redraw it after a change; the other pages can be seen on mixbook.com. Read-only.',
      inputSchema: z.object({ project_id: projectId }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['show my photo book', 'book pages'] }),
    },
    async ({ project_id }) => {
      const [project, { project: listed }] = await Promise.all([
        client.project(project_id),
        client.query<{ project: ListedProject | null }>('project', { id: project_id }),
      ]);
      const result = minifiedResult({
        project_id: project.id,
        name: project.name,
        product: project.intended_product.descriptive_name ?? project.intended_product.marketing_name,
        product_id: project.intended_product.id,
        theme: project.template.name,
        ...counts(project),
        photo_ids: project.photos.map((p) => p.id),
        contents: outlineBook(project),
      });
      return { ...result, content: [...result.content, ...(await pictures(client, [listed?.coverUrl]))] };
    },
  );

  server.registerTool(
    'mixbook_create_book',
    {
      description:
        'Start a photo book on the Mixbook account from a product and a design, and place photos already on the account in it. ' +
        'Nothing is ordered. Then use mixbook_get_project to see it and mixbook_set_text to change its texts.',
      inputSchema: z.object({
        product_id: idArg.describe('From mixbook_list_books.'),
        template_id: idArg.describe('From mixbook_search_themes, for the same product_id.'),
        title: z.string().min(1).max(100).describe('The project name. The text on the cover is set with mixbook_set_text.'),
        photo_ids: photoIds.default([]).describe('From mixbook_upload_photos or mixbook_list_photos.'),
        autofill: z.boolean().default(true).describe('Have Mixbook lay the photos out. False leaves every slot empty.'),
      }),
      annotations: ADD,
      _meta: familyMeta('change', { aliases: ['make a photo book', 'new photo book'] }),
    },
    async ({ product_id, template_id, title, photo_ids, autofill: lay }) => {
      const [sold, { categories, templates }] = await Promise.all([books(client), bookThemes(client)]);
      const book = sold.find((b) => b.id === product_id);
      if (!book) throw refuse(`Mixbook sells no photo book with product_id ${product_id}`, 'mixbook_list_books has the ids.');
      const template = templates.find((t) => t.id === template_id);
      if (!template) throw refuse(`there is no book design with template_id ${template_id}`, 'mixbook_search_themes has the ids.');
      if (template.productGroupId !== book.productGroupId) {
        throw refuse(`"${template.theme}" does not fit the ${bookName(book)}`, 'Search again with mixbook_search_themes and this product_id.');
      }
      const { project: made } = await client.mutate<{ project: ListedProject }>(
        'createProject',
        {
          productId: Number(product_id),
          templateId: Number(template_id),
          tagGroupId: Number(categories.find((c) => template.tagGroupIds.includes(c.id))!.id),
          origin: 'app',
          photoIds: photo_ids,
          quantity: 1,
          title,
        },
        'create the book',
        'Check that every photo_id is in mixbook_list_photos.',
      );
      let project: Project;
      try {
        project = await client.project(String(made.id));
        if (lay && photo_ids.length > 0) project = await autofill(client, project);
      } catch (err) {
        // The book exists, so its id must not be lost with the error.
        throw refuse(`the book was made (project ${made.id}), but its photos were not laid out: ${(err as Error).message}`, 'Do not create it again. Run mixbook_autofill on that project.');
      }
      return minifiedResult({ project_id: made.id, name: project.name, book: bookName(book), theme: template.theme, ...counts(project) });
    },
  );

  server.registerTool(
    'mixbook_add_photos',
    {
      description: 'Add photos that are on the account to a project, so that they can be placed in it. This does not place them.',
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
        'Have Mixbook lay out the photos of a project that has none on its pages yet. This also resets its texts to those of the design, and ' +
        `gives every item a new id. To add a photo to a book that is laid out, use mixbook_set_photo. ${CONFIRMED}`,
      inputSchema: z.object({ project_id: projectId, confirmToken: confirmTokenParam }),
      annotations: DESTROY,
      _meta: familyMeta('change', { aliases: ['lay out photos'] }),
    },
    async ({ project_id, confirmToken }, ctx) => {
      const project = await client.project(project_id);
      if (project.photos.length === 0) throw refuse('this project has no photos to lay out', 'Add some with mixbook_add_photos.');
      // Mixbook lays out only the photos that are not placed yet, and drops the ones that are.
      if (placed(project) > 0) {
        throw refuse('this project already has photos on its pages, and laying it out again would remove them', 'Use mixbook_set_photo to fill a slot or change a photo.');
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
      return minifiedResult({ project_id, ...counts(await autofill(client, project)) });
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
      await client.saveProject(project.id, editItemBody(project, page, item, { text_document: fitted.document }));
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
        'Put a photo in one photo slot of a project, centered and cropped to fill it. A photo that is not in the project yet is added to it. ' +
        'Returns the previous photo, so it can be put back.',
      inputSchema: z.object({
        project_id: projectId,
        item_id: idArg.describe('The item_id of a photo slot, from mixbook_get_project.'),
        photo_id: idArg.describe('A photo on the account.'),
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['swap photo', 'change cover photo'] }),
    },
    async ({ project_id, item_id, photo_id }) => {
      let project = await client.project(project_id);
      findItem(project, item_id, 'photo');
      const photoIn = (p: Project) => p.photos.find(({ id }) => String(id) === photo_id);
      if (!photoIn(project)) {
        await client.call('addPhotos', { id: project_id, body: { photo_ids: [Number(photo_id)] } });
        project = await client.project(project_id);
      }
      const photo = photoIn(project);
      if (!photo) throw refuse(`photo ${photo_id} is not on this account`, 'mixbook_list_photos has the ids.');
      const { page, item } = findItem(project, item_id, 'photo');
      await client.saveProject(project.id, editItemBody(project, page, item, { photo: { id: photo.id }, ...fillSlot(item, photo) }));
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
