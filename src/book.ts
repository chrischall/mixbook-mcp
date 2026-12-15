// Reading a Mixbook project and building the save that its editor would send.
//
// A save names every page. A page or item with only its ids is left as it is, so an edit sends one item in full.
// New items carry a fresh client id and no `id`; sending the `id: null` that autofill returns is a server error.
import { randomUUID } from 'node:crypto';
import { McpToolError } from '@chrischall/mcp-utils';
import { readStyle, readText, type TextDocument } from './text.js';

type Json = Record<string, unknown>;

export interface Photo {
  id: number;
  width: number;
  height: number;
  name?: string;
}

export interface Item extends Json {
  id: number | null;
  client_id: string;
  type: string;
  rel_width: number;
  rel_height: number;
  rel_x: number;
  rel_y: number;
  text_document?: TextDocument | null;
  photo?: { id: number } | null;
}

export interface Page {
  id: number | null;
  position: number;
  background: (Json & { id: number | null; client_id: string }) | null;
  content_items: Item[];
}

export interface Project {
  id: number;
  name: string;
  modified_at: string;
  creator: { id: number };
  template: { id: number; name?: string };
  intended_product: { id: number; descriptive_name?: string; marketing_name?: string };
  photos: Photo[];
  pages: Page[];
  stickers: Array<{ id: number }>;
  backgrounds: Array<{ id: number }>;
  hidden_sticker_ids: number[];
  hidden_background_ids: number[];
}

const COVERS: Record<string, string> = { '-1': 'front cover', '-2': 'back cover', '-3': 'spine' };
/** A page's name: "front cover", "back cover", "spine", or its number. */
export const pageName = (position: number): string => COVERS[position] ?? (position > 0 ? `page ${position}` : `inside cover ${position}`);

const isSlot = (item: Item): boolean => item.type === 'page_photo_item';
const isText = (item: Item): boolean => item.type === 'page_text_item' && Boolean(item.text_document);
const round = (n: number): number => Math.round(n * 1000) / 1000;
// Pages in reading order: front cover, the pages, back cover, spine.
const order = (p: Page): number => (p.position === -1 ? 0 : p.position > 0 ? p.position : 10_000 - p.position);

/** The texts and photo slots of each page, without the geometry nobody asks for. */
export function outlineBook(project: Project) {
  return [...project.pages]
    .sort((a, b) => order(a) - order(b))
    .map((page) => ({
      page: pageName(page.position),
      texts: page.content_items.filter(isText).map((item) => {
        const doc = item.text_document!.doc;
        const style = readStyle(doc);
        return { item_id: item.id, text: readText(doc), font: style.family, size: style.size };
      }),
      photo_slots: page.content_items.filter(isSlot).map((item) => ({
        item_id: item.id,
        photo_id: item.photo?.id ?? null,
        shape: round(item.rel_width / item.rel_height),
      })),
    }))
    .filter((p) => p.texts.length + p.photo_slots.length > 0);
}

export const photoSlots = (project: Project): Item[] => project.pages.flatMap((p) => p.content_items.filter(isSlot));

export function findItem(project: Project, itemId: string, kind: 'text' | 'photo'): { page: Page; item: Item } {
  const wanted = kind === 'text' ? isText : isSlot;
  for (const page of project.pages) {
    const item = page.content_items.find((i) => String(i.id) === itemId && wanted(i));
    if (item) return { page, item };
  }
  throw new McpToolError(`mixbook-mcp: this project has no ${kind === 'text' ? 'text' : 'photo slot'} with item id ${itemId}.`, {
    hint: 'mixbook_get_project lists them. Autofill gives every item a new id, so read the project again after it.',
  });
}

/** Where a photo goes in its slot: centered, filling it, with the overhang cropped. */
export function fillSlot(slot: Item, photo: Photo) {
  const ratio = photo.width / photo.height;
  const wide = ratio > slot.rel_width / slot.rel_height;
  const width = wide ? slot.rel_height * ratio : slot.rel_width;
  const height = wide ? slot.rel_height : slot.rel_width / ratio;
  return {
    image_width: width,
    image_height: height,
    image_offset_x: (slot.rel_width - width) / 2,
    image_offset_y: (slot.rel_height - height) / 2,
    image_rotation: 0,
  };
}

const only = ({ id }: { id: number }) => ({ id });
const refs = (ids: number[]) => [...new Set(ids)].map((id) => ({ id }));
const keepPage = (page: Page): Json => ({ id: page.id, client_id: `page-${page.id}` });

function saveBody(project: Project, pages: Json[], used: Page[], trigger: string): Json {
  const stickers = used.flatMap((p) => p.content_items.flatMap((i) => (i.sticker as { id: number } | undefined)?.id ?? []));
  const backgrounds = used.flatMap((p) => (p.background?.background as { id: number } | undefined)?.id ?? []);
  return {
    trigger,
    project: {
      id: project.id,
      name: project.name,
      creator: only(project.creator),
      pages,
      photos: refs(project.photos.map((p) => p.id)),
      deleted_photo_ids: [],
      stickers: refs([...project.stickers.map((s) => s.id), ...stickers]),
      hidden_sticker_ids: project.hidden_sticker_ids,
      backgrounds: refs([...project.backgrounds.map((b) => b.id), ...backgrounds]),
      hidden_background_ids: project.hidden_background_ids,
      variables: [],
      intended_product: only(project.intended_product),
      template: only(project.template),
      modified_at: new Date(project.modified_at).toISOString(),
    },
  };
}

/** A save that changes one item and leaves the rest of the project alone. */
export function editItemBody(project: Project, page: Page, item: Item, change: Json): Json {
  const pages = project.pages.map((p): Json => {
    if (p !== page) return keepPage(p);
    return {
      ...keepPage(p),
      position: p.position,
      creator: only(project.creator),
      background: p.background && { id: p.background.id, client_id: p.background.client_id },
      content_items: p.content_items.map((i) =>
        i === item ? { ...i, creator: only(project.creator), ...change } : { id: i.id, client_id: i.client_id, type: i.type },
      ),
    };
  });
  return saveBody(project, pages, [], 'autosave');
}

/** An item as autofill returned it, ready to be saved as a new one. */
function newItem(item: Json, creator: { id: number }): Json {
  const { id: _id, style, logo, ...rest } = item as Json & { style?: Json; logo?: { id: number } };
  const made: Json = { ...rest, client_id: randomUUID(), creator };
  if (style) {
    const { id: _styleId, shape, ...look } = style as Json & { shape?: { id: number } };
    made.style = { ...look, client_id: randomUUID(), shape: shape ? only(shape) : null };
  }
  if (logo) made.logo_id = logo.id;
  for (const key of ['photo', 'sticker', 'background']) {
    const asset = made[key] as { id: number } | null | undefined;
    if (asset) made[key] = only(asset);
  }
  return made;
}

function newBackground(background: Json | null, creator: { id: number }): Json | null {
  if (!background) return null;
  // The editor leaves these four out of a background.
  const { type: _t, overflow: _o, related_item_id: _r, related_item_client_id: _c, ...rest } = newItem(background, creator);
  return rest;
}

/** A save that replaces the project's pages with the ones autofill laid out. */
export function autofillBody(project: Project, filled: Page[]): Json {
  const creator = only(project.creator);
  const current = new Map(project.pages.map((p) => [p.position, p]));
  const pages = filled.map((page): Json => {
    const old = current.get(page.position);
    return {
      ...(old ? keepPage(old) : { client_id: randomUUID() }),
      position: page.position,
      creator,
      background: newBackground(page.background, creator),
      content_items: page.content_items.map((i) => newItem(i, creator)),
    };
  });
  const untouched = project.pages.filter((p) => !filled.some((f) => f.position === p.position));
  return saveBody(project, [...pages, ...untouched.map(keepPage)], filled, 'autofill');
}
