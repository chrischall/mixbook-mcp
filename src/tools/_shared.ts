import { CONFIRM_FLOW_SENTENCE, CONFIRM_INJECTION_RULE, McpToolError, mintMeta } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { finishCalendar } from '../calendar.js';
import { editBody, type Edit, type Focus, type Photo, type Project } from '../book.js';
import type { MixbookClient } from '../client.js';

/** A refusal the user can act on: what went wrong, and what to do about it. */
export const refuse = (message: string, hint: string): McpToolError => new McpToolError(`mixbook-mcp: ${message}`, { hint });

/** Mixbook's prices are in cents. */
export const usd = (cents: number): number => cents / 100;

/** An id argument. Mixbook returns some ids as numbers and some as text, so a tool takes either. */
export const idArg = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);

export const READ = { readOnlyHint: true, openWorldHint: true } as const;
/** A change that can be put back by calling a tool again. */
export const EDIT = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
export const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
export const DESTROY = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

export const familyMeta = mintMeta('family');
export const CONFIRMED = `${CONFIRM_FLOW_SENTENCE} ${CONFIRM_INJECTION_RULE}`;

const mimeOf = (bytes: Uint8Array): string => (bytes[0] === 0x89 ? 'image/png' : 'image/jpeg');
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
export const imageContent = (bytes: Uint8Array) => ({ type: 'image' as const, data: base64(bytes), mimeType: mimeOf(bytes) });
export const dataUrl = (bytes: Uint8Array): string => `data:${mimeOf(bytes)};base64,${base64(bytes)}`;

/** Show a picture beside a result. A picture that will not load is left out: it never fails the tool. */
export async function pictures(client: MixbookClient, urls: Array<string | null | undefined>) {
  const loaded = await Promise.all(urls.map(async (url) => (url ? client.image(url).catch(() => undefined) : undefined)));
  return loaded.filter((p) => p !== undefined).map(imageContent);
}

/** Save changes to a project. A calendar that Mixbook left unfinished is finished with it. */
export const saveEdit = (client: MixbookClient, project: Project, edit: Edit): Promise<void> =>
  client.saveProject(project.id, editBody(project, { ...edit, ...finishCalendar(project, edit) }));

/** The project to work on, as every tool asks for it. */
export const projectId = idArg.describe('The project_id from mixbook_list_projects or mixbook_create_project.');

/** A page, by its number or by the name mixbook_get_project gives it. */
export const pageArg = z.union([z.string().min(1), z.number().int().positive()]).transform(String);

/** A photo of the project, which is added to it first if it is only on the account. */
export async function withPhoto(client: MixbookClient, project: Project, photoId: string): Promise<{ project: Project; photo: Photo }> {
  const found = await withPhotos(client, project, [photoId]);
  return { project: found.project, photo: found.photos[0]! };
}

/** The same for many, in the order of their ids. */
export async function withPhotos(client: MixbookClient, project: Project, photoIds: string[], hint = 'mixbook_list_photos has the ids.'): Promise<{ project: Project; photos: Photo[] }> {
  const missingFrom = (p: Project) => [...new Set(photoIds)].filter((id) => !p.photos.some((photo) => String(photo.id) === id));
  const missing = missingFrom(project);
  if (missing.length) {
    await client.call('addPhotos', { id: project.id, body: { photo_ids: missing.map(Number) } });
    project = await client.project(String(project.id));
    const gone = missingFrom(project);
    if (gone.length) throw refuse(`photo ${gone.join(', ')} is not on this account`, hint);
  }
  return { project, photos: photoIds.map((id) => project.photos.find((p) => String(p.id) === id)!) };
}

/** Where to crop a photo, as tools ask for it. */
export const focusArgs = {
  focus_x: z.number().min(0).max(1).default(0.5).describe('The point of the photo to have in the middle of the box: 0 is its left edge, 1 its right edge.'),
  focus_y: z.number().min(0).max(1).default(0.5).describe('The same from top to bottom: 0 is the top edge.'),
  zoom: z.number().min(1).max(10).default(1).describe('1 shows as much of the photo as fits, 2 half of that.'),
};
export const focusOf = ({ focus_x, focus_y, zoom }: { focus_x: number; focus_y: number; zoom: number }): Focus => ({ x: focus_x, y: focus_y, zoom });
