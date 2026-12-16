// Reading a Mixbook project and building the save that its editor would send.
//
// A save names every page. A page or item with only its ids is left as it is, so an edit sends one item in full.
// New items carry a fresh client id and no `id`; sending the `id: null` that autofill returns is a server error.
import { randomUUID } from 'node:crypto';
import { McpToolError } from '@chrischall/mcp-utils';
import type { TextDocument } from './text.js';

type Json = Record<string, unknown>;

/** A photo, sticker or background picture, with copies of it in several sizes. */
export interface Asset {
  id: number;
  width?: number;
  height?: number;
  urls?: Array<{ width: number; height: number; url: string | null }>;
  is_foil?: boolean;
}

export interface Photo extends Asset {
  width: number;
  height: number;
  name?: string;
  /** The time on the camera's clock, without a zone. */
  taken_at?: string | null;
  location_latitude?: string | null;
  location_longitude?: string | null;
  /** 16 hexadecimal digits that are nearly the same for nearly the same picture. */
  perceptual_hash?: string | null;
}

/** 1 moves, 2 draws a line and 3 a curve. The numbers are parts of the item's width and height, in turn. */
export interface PathCommand {
  type: number;
  data: number[];
}

/** Lengths are in page units, colors are 0xRRGGBB and alphas run from 0 to 1. */
export interface ItemStyle {
  border_alpha?: number;
  border_thickness?: number;
  border_color?: number;
  fill_color?: number;
  fill_alpha?: number;
  transparency_alpha?: number;
  drop_shadow_alpha?: number;
  drop_shadow_angle?: number;
  drop_shadow_blur_x?: number;
  drop_shadow_blur_y?: number;
  drop_shadow_color?: number;
  drop_shadow_distance?: number;
  drop_shadow_strength?: number;
  shape?: { id: number; path_commands?: PathCommand[] } | null;
}

/** Something on a page. `rel_x` and `rel_y` are its center, counted from the center of the page. */
export interface Item extends Json {
  id: number | null;
  client_id: string;
  type: string;
  rel_width: number;
  rel_height: number;
  rel_x: number;
  rel_y: number;
  text_document?: TextDocument | null;
  /** Set here, not by Mixbook: it still has this text in the old format only. */
  is_old_text?: boolean;
  photo?: { id: number } | null;
  sticker?: Asset | null;
  background?: Asset | null;
  /** The other half of a picture across two facing pages. */
  related_item_id?: number | null;
  related_item_client_id?: string | null;
  rotation?: number | null;
  style?: ItemStyle | null;
  border_radius?: number | null;
  /** How the picture lies in its box. A sticker has none of these. */
  image_offset_x?: number | null;
  image_offset_y?: number | null;
  image_width?: number | null;
  image_height?: number | null;
  image_rotation?: number | null;
  is_flipped?: boolean | null;
  /** An event or a photo on a day of a calendar. */
  event_id?: number;
  date?: string;
  start_date?: string;
  background_alpha?: number | null;
  effects?: Array<{ color_matrix?: string | null; saturation?: number; luminance?: number; contrast?: number; color?: string | number | null; tint_color?: number; tint_percentage?: number }> | null;
}

/** What lies under a page: a color, or a picture on top of one. */
export interface Background extends Json {
  id: number | null;
  client_id: string;
  rel_x?: number;
  rel_y?: number;
  rel_width?: number;
  rel_height?: number;
  background?: Asset | null;
  style?: ItemStyle | null;
}

export interface Page {
  id: number | null;
  position: number;
  background: Background | null;
  content_items: Item[];
}

export interface Project {
  id: number;
  name: string;
  modified_at: string;
  creator: { id: number };
  template: { id: number; name?: string; theme?: { id: number } | null };
  intended_product: { id: number; descriptive_name?: string; marketing_name?: string; width: number; height: number; effective_aspect_ratio: number };
  photos: Photo[];
  pages: Page[];
  stickers: Array<{ id: number }>;
  backgrounds: Array<{ id: number }>;
  hidden_sticker_ids: number[];
  hidden_background_ids: number[];
}

const NAMES: Record<string, string> = {
  '-1': 'front cover', '-2': 'back cover', '-3': 'spine', '-4': 'front inside jacket', '-5': 'back inside jacket', '-6': 'front inside', '-7': 'back inside',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A calendar numbers its pages by month, year and side: -1272 is January 2027, the side with the days. */
export const calendarPage = (position: number) =>
  position < -1000 ? { month: Math.floor(-position / 1000), year: 2000 + (Math.floor(-position / 10) % 100), days: -position % 10 === 2 } : undefined;

/** What a page is called: "front cover", "page 3", "January 2027 picture". The tools take these names too. */
export function pageName(position: number): string {
  const at = calendarPage(position);
  if (at) return `${MONTHS[at.month - 1]} ${at.year} ${at.days ? 'days' : 'picture'}`;
  return position > 0 ? `page ${position}` : (NAMES[position] ?? `page ${position}`);
}

const isSlot = (item: Item): boolean => item.type === 'page_photo_item';
export const isText = (item: Item): boolean => item.type === 'page_text_item' && Boolean(item.text_document);

/** Front cover, what is inside, back cover, then the spine and jacket. */
function order({ position }: Page): number {
  const at = calendarPage(position);
  if (at) return at.year * 24 + at.month * 2 + Number(at.days);
  if (position > 0) return position;
  return position === -1 ? 0 : position <= -6 ? -position / 10 : 100_000 - position;
}
export const inOrder = (pages: Page[]): Page[] => [...pages].sort((a, b) => order(a) - order(b));

/** The numbered pages of a book; a calendar, card or print has only named ones, and all of them count. */
export const insidePages = (project: Project): Page[] => {
  const numbered = project.pages.filter((p) => p.position > 0);
  return numbered.length ? numbered : project.pages;
};

/** A picture across two facing pages is saved as two linked items, one on each page. Both must hold the same photo. */
export const otherHalf = (project: Project, item: Item): Item | undefined =>
  item.related_item_id ? project.pages.flatMap((p) => p.content_items).find((i) => i.id === item.related_item_id && isSlot(i)) : undefined;

/** The photo slots in reading order. A picture across two pages is one slot. */
export function photoSlots(project: Project): Item[] {
  const slots = inOrder(project.pages).flatMap((p) => p.content_items.filter(isSlot));
  return slots.filter((slot, i) => !slots.slice(0, i).some((s) => s.id === slot.related_item_id));
}

/** The photos of a project that are on none of its pages. */
export function unplacedPhotos(project: Project): Photo[] {
  // The slots, and the photos on the days of a calendar.
  const placed = new Set(project.pages.flatMap((p) => p.content_items.map((i) => i.photo?.id)));
  return project.photos.filter((p) => !placed.has(p.id));
}

export function findPage(project: Project, wanted: string): Page {
  const name = /^\d+$/.test(wanted) ? `page ${wanted}` : wanted.trim().toLowerCase();
  const page = project.pages.find((p) => pageName(p.position).toLowerCase() === name);
  if (page) return page;
  throw new McpToolError(`mixbook-mcp: this project has no page called "${wanted}".`, { hint: `It has: ${inOrder(project.pages).map((p) => pageName(p.position)).join(', ')}.` });
}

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

/** The point of a photo, from 0 to 1 each way, that a crop has in its middle, and how much closer than needed it is. */
export interface Focus {
  x: number;
  y: number;
  zoom: number;
}

/** Where a photo goes in its slot: filling it, with the overhang cropped, around its middle or another point. */
export function fillSlot(slot: Item, photo: Photo, { x, y, zoom }: Focus = { x: 0.5, y: 0.5, zoom: 1 }) {
  const ratio = photo.width / photo.height;
  const wide = ratio > slot.rel_width / slot.rel_height;
  const width = zoom * (wide ? slot.rel_height * ratio : slot.rel_width);
  const height = zoom * (wide ? slot.rel_height : slot.rel_width / ratio);
  // The edge of the photo never comes inside the slot.
  const offset = (box: number, size: number, at: number) => Math.min(0, Math.max(box - size, box / 2 - at * size));
  return {
    image_width: width,
    image_height: height,
    image_offset_x: offset(slot.rel_width, width, x),
    image_offset_y: offset(slot.rel_height, height, y),
    image_rotation: 0,
  };
}

const only = ({ id }: { id: number }) => ({ id });
const refs = (ids: number[]) => [...new Set(ids)].map((id) => ({ id }));
const keepPage = (page: Page): Json => ({ id: page.id, client_id: `page-${page.id}` });

function saveBody(project: Project, pages: Json[], used: Page[], trigger: string): Json {
  const stickers = used.flatMap((p) => p.content_items.flatMap((i) => i.sticker?.id ?? []));
  const backgrounds = used.flatMap((p) => p.background?.background?.id ?? []);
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

/**
 * What to change in a project. `lists` has the items of the pages that gain or lose some: one without an id is new, and
 * one left out is taken off.
 */
export interface Edit {
  changes?: Map<Item, object>;
  added?: Page[];
  lists?: Map<Page, Item[]>;
  backgrounds?: Map<Page, Background>;
}

/** A save that makes some changes and leaves the rest of the project alone. */
export function editBody(project: Project, { changes = new Map(), added = [], lists = new Map(), backgrounds = new Map() }: Edit): Json {
  const creator = only(project.creator);
  const touched = (p: Page) => lists.has(p) || backgrounds.has(p) || p.content_items.some((i) => changes.has(i));
  const pages = project.pages.map((p): Json => {
    if (!touched(p)) return keepPage(p);
    const saved = (i: Item, at: number): Json => {
      if (i.id === null) return newItem(i, creator);
      // Mixbook answers an error for a page whose first item is a text it still has in the old format.
      const { is_old_text, ...item } = i;
      return changes.has(i) || (is_old_text && at === 0) ? { ...item, creator, ...changes.get(i) } : { id: i.id, client_id: i.client_id, type: i.type };
    };
    const under = backgrounds.get(p);
    const old = p.background && { id: p.background.id, client_id: p.background.client_id };
    return {
      ...keepPage(p),
      position: p.position,
      creator,
      background: under ? { ...newBackground(under, creator), ...old } : old,
      content_items: (lists.get(p) ?? p.content_items).map(saved),
    };
  });
  const changed = project.pages.filter(touched).map((p) => ({ ...p, background: backgrounds.get(p) ?? p.background, content_items: lists.get(p) ?? p.content_items }));
  return saveBody(project, [...pages, ...added.map((p) => newPage(p, creator))], [...changed, ...added], 'autosave');
}

const photoChange = (slot: Item, photo: Photo, focus?: Focus): Json => ({ photo: only(photo), ...fillSlot(slot, photo, focus) });

/** What to save to put a photo in a slot. */
export function placePhoto(project: Project, slot: Item, photo: Photo, focus?: Focus): Map<Item, Json> {
  const other = otherHalf(project, slot);
  return new Map([slot, ...(other ? [other] : [])].map((half) => [half, photoChange(half, photo, focus)]));
}

/** Pair photos with the slots of one page so that wide photos go in wide slots. */
function pair(slots: Item[], photos: Photo[]): Array<[Item, Photo]> {
  const byShape = [...photos].sort((a, b) => a.width / a.height - b.width / b.height);
  return slots
    .slice(0, photos.length)
    .sort((a, b) => a.rel_width / a.rel_height - b.rel_width / b.rel_height)
    .map((slot, i) => [slot, byShape[i]!]);
}

/** Put photos, in their order, in the empty slots in reading order. `left` found no slot. */
export function fillEmptySlots(project: Project, photos: Photo[]): { changes: Map<Item, Json>; left: Photo[] } {
  const changes = new Map<Item, Json>();
  const slots = new Set(photoSlots(project).filter((s) => !s.photo));
  let next = 0;
  for (const page of inOrder(project.pages)) {
    const empty = page.content_items.filter((i) => slots.has(i));
    for (const [slot, photo] of pair(empty, photos.slice(next, next + empty.length))) {
      for (const [half, change] of placePhoto(project, slot, photo)) changes.set(half, change);
    }
    next += empty.length;
  }
  return { changes, left: photos.slice(next) };
}

/**
 * New pages at the end of a book for photos that have no slot. Each copies the look of a page the book has, without
 * its texts. They come in twos, because a sheet has two sides. `left` did not fit within `most` pages.
 */
export function extraPages(project: Project, photos: Photo[], most: number): { added: Page[]; left: Photo[] } {
  const inside = inOrder(project.pages.filter((p) => p.position > 0));
  // A copy of one page cannot hold half of a picture across two.
  const models = inside.filter((p) => p.content_items.some(isSlot) && !p.content_items.some((i) => i.related_item_id));
  const added: Page[] = [];
  let left = photos;
  let last = inside.at(-1)?.position ?? 0;
  const turn = [0, 0];
  while (models.length > 0 && left.length > 0 && last + 2 <= most) {
    for (const position of [last + 1, last + 2]) {
      // A left page is modeled on a left page where there is one.
      const side = models.filter((m) => m.position % 2 === position % 2);
      const choices = side.length ? side : models;
      const size = (m: Page) => m.content_items.filter(isSlot).length;
      const start = turn[position % 2]!++;
      const around = choices.map((_, i) => choices[(start + i) % choices.length]!);
      const model = around.find((m) => size(m) <= left.length) ?? around.reduce((a, b) => (size(b) < size(a) ? b : a));
      const slots = model.content_items.filter(isSlot);
      const filled = new Map(pair(slots, left.slice(0, slots.length)));
      left = left.slice(filled.size);
      added.push({
        id: null,
        position,
        background: model.background,
        content_items: slots.filter((s) => filled.has(s)).map((s) => ({ ...s, ...photoChange(s, filled.get(s)!) })),
      });
    }
    last += 2;
  }
  return { added, left };
}

/** An item as autofill returned it, ready to be saved as a new one. */
function newItem(item: Json, creator: { id: number }): Json {
  const { id: _id, is_old_text: _old, style, logo, ...rest } = item as Json & { style?: Json; logo?: { id: number } };
  // Two halves of a picture name each other by these ids.
  const made: Json = { ...rest, client_id: item.related_item_client_id ? item.client_id : randomUUID(), creator };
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

function newBackground(background: Background | null, creator: { id: number }): Json | null {
  if (!background) return null;
  // The editor leaves these four out of a background.
  const { type: _t, overflow: _o, related_item_id: _r, related_item_client_id: _c, ...rest } = newItem(background, creator);
  return rest;
}

const newPage = (page: Page, creator: { id: number }): Json => ({
  client_id: randomUUID(),
  position: page.position,
  creator,
  background: newBackground(page.background, creator),
  content_items: page.content_items.map((i) => newItem(i, creator)),
});

/** A save that replaces the project's pages with ones that Mixbook laid out, in another design if one is given. */
export function replaceBody(project: Project, filled: Page[], templateId = project.template.id): Json {
  const creator = only(project.creator);
  const current = new Map(project.pages.map((p) => [p.position, p]));
  const pages = filled.map((page): Json => {
    const old = current.get(page.position);
    return { ...newPage(page, creator), ...(old ? keepPage(old) : {}) };
  });
  const untouched = project.pages.filter((p) => !filled.some((f) => f.position === p.position));
  return saveBody({ ...project, template: { id: templateId } }, [...pages, ...untouched.map(keepPage)], filled, 'autofill');
}
