import type { McpServer } from '@modelcontextprotocol/server';
import { confirmTokenParam, confirmWrite, messageOf, minifiedResult } from '@chrischall/mcp-utils';
import { registerUploadSlotsTool } from '@chrischall/mcp-utils/export';
import { z } from 'zod';
import type { MixbookClient } from '../client.js';
import { MAX_PHOTO_BYTES, PHOTO_MIME_TYPES, UPLOAD_SLOT_TOOL, photoRef, readPhoto } from '../photos.js';
import { ADD, CONFIRMED, DESTROY, READ, familyMeta, idArg, pictures } from './_shared.js';

interface AccountPhoto {
  id: string;
  name: string;
  createdAt: string | null;
  takenAt: string | null;
  urls: { small: string } | null;
}

const MOST_PICTURES = 12;
const readPhotos = async (client: MixbookClient, offset: number, limit: number) =>
  (await client.query<{ myPhotos: AccountPhoto[] }>('photos', { offset, limit })).myPhotos;

export function registerPhotoTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_list_photos',
    {
      description: 'List the photos on the Mixbook account. Read-only.',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).default(30),
        offset: z.number().int().min(0).default(0),
        show: z.boolean().default(false).describe(`Also return small pictures of the first ${MOST_PICTURES}, in the same order.`),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['my mixbook photos'] }),
    },
    async ({ limit, offset, show }) => {
      const photos = await readPhotos(client, offset, limit);
      const result = minifiedResult({
        photos: photos.map((p) => ({ photo_id: p.id, name: p.name, taken: p.takenAt, added: p.createdAt })),
        ...(photos.length === limit ? { next_offset: offset + limit } : {}),
      });
      if (!show) return result;
      return { ...result, content: [...result.content, ...(await pictures(client, photos.slice(0, MOST_PICTURES).map((p) => p.urls?.small)))] };
    },
  );

  server.registerTool(
    'mixbook_upload_photos',
    {
      description: `Upload photos to the Mixbook account, to use in a book. ${CONFIRMED}`,
      inputSchema: z.object({ photos: z.array(photoRef).min(1).max(20), confirmToken: confirmTokenParam }),
      annotations: ADD,
      _meta: familyMeta('change', { aliases: ['add photos to mixbook'] }),
    },
    async ({ photos, confirmToken }, ctx) => {
      const files = await Promise.all(photos.map(readPhoto));
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_upload_photos',
        action: 'mixbook.photo.upload',
        summary: `Upload ${files.length === 1 ? files[0]!.fileName : `${files.length} photos`} to the Mixbook account`,
        account: undefined,
        target: files.map((f) => f.sha256).join(','),
        payload: { files: files.map((f) => ({ file: f.fileName, size_bytes: f.sizeBytes, sha256: f.sha256 })) },
        confirmToken,
      });
      if (gate) return gate;
      const uploaded: object[] = [];
      const failed: object[] = [];
      for (const file of files) {
        // One at a time, and one that fails does not lose the ids of the others.
        try {
          const photo = await client.uploadPhoto(file.bytes, file.fileName, file.mimeType);
          uploaded.push({ photo_id: photo.id, name: photo.name, width: photo.width, height: photo.height });
          await file.release();
        } catch (err) {
          failed.push({ file: file.fileName, error: messageOf(err) });
        }
      }
      return minifiedResult({ uploaded, ...(failed.length ? { failed, note: 'Check mixbook_list_photos before sending a failed one again.' } : {}) });
    },
  );

  server.registerTool(
    'mixbook_delete_photos',
    {
      description: `Delete photos from the Mixbook account, permanently. ${CONFIRMED}`,
      inputSchema: z.object({ photo_ids: z.array(idArg).min(1).max(100), confirmToken: confirmTokenParam }),
      annotations: DESTROY,
      _meta: familyMeta('change', { aliases: ['remove mixbook photos'] }),
    },
    async ({ photo_ids, confirmToken }, ctx) => {
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_delete_photos',
        action: 'mixbook.photo.delete',
        summary: `Permanently delete ${photo_ids.length} photo(s) from the Mixbook account: ${photo_ids.join(', ')}`,
        account: undefined,
        target: photo_ids.join(','),
        payload: { photo_ids },
        confirmToken,
      });
      if (gate) return gate;
      await client.call('deletePhotos', { body: { photo_ids: photo_ids.map(Number) } });
      return minifiedResult({ deleted: photo_ids });
    },
  );

  registerUploadSlotsTool(server, {
    name: UPLOAD_SLOT_TOOL,
    consumers: 'mixbook_upload_photos (`photos[].blobKey`); the stored copy is deleted once it is used',
    allowedMime: PHOTO_MIME_TYPES,
    maxBytes: MAX_PHOTO_BYTES,
    noStoreHint: 'On a local install, put the photos in the upload folder (MIXBOOK_UPLOAD_DIR) and pass each `path` to mixbook_upload_photos.',
    _meta: familyMeta('change', { aliases: ['upload photo'] }),
  });
}
