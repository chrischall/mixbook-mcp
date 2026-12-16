import { CONFIRM_FLOW_SENTENCE, CONFIRM_INJECTION_RULE, McpToolError, mintMeta } from '@chrischall/mcp-utils';
import { z } from 'zod';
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
