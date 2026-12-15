// The photos an upload is given: files in the upload folder on a local install, or upload slots on a hosted one.
// mcp-utils vets both (folder, file type, real image bytes, size) and refuses a path when hosted.
import { resolveOutputDir } from '@chrischall/mcp-utils';
import { resolveUploadSource, type UploadSource } from '@chrischall/mcp-utils/export';
import { z } from 'zod';

export const UPLOAD_SLOT_TOOL = 'mixbook_upload_slots';
export const MAX_PHOTO_BYTES = 50 * 1024 * 1024;
export const PHOTO_MIME_TYPES = ['image/jpeg', 'image/png'];

export const photoRef = z.object({
  path: z.string().optional().describe('Local install: a JPEG or PNG in the upload folder (MIXBOOK_UPLOAD_DIR, default ~/Downloads/mixbook-mcp).'),
  blobKey: z.string().optional().describe(`Hosted connector: the blobKey from ${UPLOAD_SLOT_TOOL}, after the photo was PUT to it.`),
});

/** Read and vet one photo. Reading never deletes an upload; call `release()` once it is used. */
export function readPhoto(ref: z.infer<typeof photoRef>): Promise<UploadSource> {
  const dir = resolveOutputDir(undefined, 'MIXBOOK_UPLOAD_DIR', { name: 'mixbook-mcp' });
  return resolveUploadSource(ref, {
    maxBytes: MAX_PHOTO_BYTES,
    allowedMimeTypes: PHOTO_MIME_TYPES,
    path: { mimeByExt: { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }, allowedRoots: [dir], baseDir: dir, denyHiddenSegments: true },
    names: { path: 'path', blobKey: 'blobKey', slotTool: UPLOAD_SLOT_TOOL },
  });
}
