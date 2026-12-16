// How a page looks: its layout, background and stickers. The rules are those of Mixbook's editor, except that nothing
// the user made is dropped: words go into the new text boxes, and what finds no place stays where it was.
import { randomUUID } from 'node:crypto';
import { McpToolError } from '@chrischall/mcp-utils';
import { calendarPage, fillSlot, pageName, type Asset, type Background, type Item, type Page, type Photo, type Project } from './book.js';
import { plainStyle } from './calendar.js';
import { POINTS_PER_UNIT, fitText, readStyle, readText, type FontMetrics, type TextStyle } from './text.js';

/** An arrangement for one page or for two facing ones, with the photos and words of its sample still in it. */
export interface Layout {
  client_id: string;
  aspect_ratio: number;
  /** Belongs to a theme, so it has its colors and words. */
  is_thematic: boolean;
  pages: Page[];
}

export const PHOTO = 'page_photo_item';
export const TEXT = 'page_text_item';
const LOGO = 'page_logo_item';
/** A colored box, which belongs to the layout it came with. */
export const BOX = 'page_container_item';
export const STICKER = 'page_sticker_item';
/** How far a background goes past each edge of its page, to be cut off. */
const BLEED = 0.035625;

/** Width and height of a page in page units: the shorter side is 1. */
export const sizeOf = (ratio: number) => ({ width: Math.max(ratio, 1), height: Math.max(1 / ratio, 1) });

/**
 * The id of a sticker or background with its size: 5874153-2644x2454. Mixbook has no way to look one up, and the size
 * is needed to place it.
 */
export const artId = ({ id, width, height }: Asset): string => `${id}-${width}x${height}`;
export function readArtId(id: string): { id: number; width: number; height: number } {
  const [asset, width, height] = id.split(/[-x]/).map(Number) as [number, number, number];
  return { id: asset, width, height };
}

// ── layouts ─────────────────────────────────────────────────────────────────

/** The page or the two facing pages that a layout is for. */
export function pagesFor(project: Project, page: Page, both: boolean): Page[] {
  const at = calendarPage(page.position);
  if (at?.days || (page.position <= -3 && page.position >= -5)) {
    throw new McpToolError(`mixbook-mcp: there are no layouts for the ${pageName(page.position)}.`, { hint: at ? 'Use the picture page of that month.' : 'Use a cover or a page inside.' });
  }
  if (!both) return [page];
  const left = page.position - (page.position % 2);
  const pair = [left, left + 1].map((position) => project.pages.find((p) => p.position === position));
  if (page.position < 1 || !pair[0] || !pair[1]) {
    throw new McpToolError(`mixbook-mcp: the ${pageName(page.position)} has no page beside it.`, { hint: 'Leave both_pages out.' });
  }
  return pair as Page[];
}

const isCover = (position: number): boolean => position === -1 || position === -2;

/** The layouts that fit those pages. `covers` has a front and a back cover in each. */
export function layoutsFor(pages: Page[], layouts: Layout[], covers: Layout[]): Layout[] {
  const { position } = pages[0]!;
  const fronts = position === -1 ? covers.map((l) => ({ ...l, pages: l.pages.slice(0, 1) })) : [];
  // A theme's own layout for a cover has the cover's position, and one for a page inside has another.
  const fits = (l: Layout) => l.pages.length === pages.length && (!l.is_thematic || (isCover(position) ? l.pages[0]!.position === position : !isCover(l.pages[0]!.position)));
  return [...fronts, ...layouts.filter(fits)];
}

/** The photo slots of some pages. Two halves of a picture are one slot. */
const slotsOf = (items: Item[]): Item[] => {
  const slots = items.filter((i) => i.type === PHOTO);
  return slots.filter((slot, i) => !slots.slice(0, i).some((s) => s.client_id === slot.related_item_client_id));
};
export const slotCount = (layout: Layout): number => slotsOf(layout.pages.flatMap((p) => p.content_items)).length;
export const textCount = (layout: Layout): number => layout.pages.flatMap((p) => p.content_items).filter((i) => i.type === TEXT).length;

/** The photos on some pages, each as often as it is there. */
export const photosOn = (project: Project, pages: Page[]): Photo[] =>
  slotsOf(pages.flatMap((p) => p.content_items)).flatMap((s) => project.photos.find((p) => p.id === s.photo?.id) ?? []);

/** A text that Mixbook fills in, such as the name of a month, stays as it is. */
export const isFilledIn = (item: Item): boolean => Boolean(item.text_document?.doc.includes('variable='));
const wordsOf = (item: Item): string => (item.text_document ? readText(item.text_document.doc).trim() : '');
/** How large the words of a text are, or could be in an empty one. */
const sizeOfText = (item: Item): number => (wordsOf(item) ? readStyle(item.text_document!.doc).size : item.rel_height * POINTS_PER_UNIT);
/** Titles first, then down the page. */
const byWeight = (a: Item, b: Item) => sizeOfText(b) - sizeOfText(a) || a.rel_y - b.rel_y || a.rel_x - b.rel_x;
/** The texts that a new layout has to find a place for. */
export const textsOn = (pages: Page[]): Item[] => pages.flatMap((p) => p.content_items.filter((i) => i.type === TEXT && wordsOf(i) && !isFilledIn(i)));

/** Put each photo in the slot that suits its shape, as the editor does. */
function dealPhotos(slots: Item[], photos: Photo[]): Map<Item, Photo> {
  const left = [...photos];
  const dealt = new Map<Item, Photo>();
  for (const slot of slots) {
    const shape = slot.rel_width / slot.rel_height;
    const misfit = ({ width, height }: Photo) => Math.abs(width / height - shape) + (Math.sign(width - height) === Math.sign(shape - 1) ? -1 : 1);
    const [best] = [...left].sort((a, b) => misfit(a) - misfit(b));
    if (!best) break;
    left.splice(left.indexOf(best), 1);
    dealt.set(slot, best);
  }
  return dealt;
}

export interface NewLook {
  lists: Map<Page, Item[]>;
  backgrounds: Map<Page, Background>;
  /** Words of the layout's sample that are on the page now. */
  samples: string[];
  /** Words that are on a photo now, because the layout has no text box or other space for them. */
  onPhotos: string[];
}

type Box = Pick<Item, 'rel_x' | 'rel_y' | 'rel_width' | 'rel_height'>;
const overlap = (a: Box, b: Box): boolean =>
  2 * Math.abs(a.rel_x - b.rel_x) < a.rel_width + b.rel_width && 2 * Math.abs(a.rel_y - b.rel_y) < a.rel_height + b.rel_height;

/** The free place on a page that is nearest to where a text is. */
function freeSpot(text: Item, taken: Item[], page: { width: number; height: number }): Box | undefined {
  const STEP = 0.01;
  const MARGIN = 0.04;
  const along = (size: number, box: number) => {
    const most = size / 2 - MARGIN - box / 2;
    return most < 0 ? [] : Array.from({ length: Math.floor((2 * most) / STEP) + 1 }, (_, i) => i * STEP - most);
  };
  const far = (b: Box) => Math.hypot(b.rel_x - text.rel_x, b.rel_y - text.rel_y);
  return along(page.width, text.rel_width)
    .flatMap((rel_x) => along(page.height, text.rel_height).map((rel_y) => ({ rel_x, rel_y, rel_width: text.rel_width, rel_height: text.rel_height })))
    .filter((spot) => !taken.some((i) => overlap(i, spot)))
    .reduce<Box | undefined>((a, b) => (a && far(a) <= far(b) ? a : b), undefined);
}

/** Put a layout on its pages, with the photos and words they have. */
export async function applyLayout(project: Project, pages: Page[], layout: Layout, measure: (style: TextStyle, text: string) => Promise<FontMetrics>): Promise<NewLook> {
  const own = pages.map((p) => p.content_items);
  if (own.flat().some((i) => i.type === PHOTO && i.related_item_id && !own.flat().some((other) => other.id === i.related_item_id))) {
    throw new McpToolError('mixbook-mcp: this page has half of a picture that goes across two pages.', { hint: 'Use both_pages, which changes the two together. Nothing was changed.' });
  }
  const [page, made] = [sizeOf(project.intended_product.effective_aspect_ratio), sizeOf(layout.aspect_ratio)];
  const [scaleX, scaleY] = [page.width / made.width, page.height / made.height];
  const ids = new Map(layout.pages.flatMap((p) => p.content_items.map((i) => [i.client_id, randomUUID()])));
  const fresh = layout.pages.map(({ content_items }, at) =>
    content_items
      .filter((i) => i.type !== LOGO || !own[at]!.some((o) => o.type === LOGO))
      .map((i): Item => ({
        ...i, id: null, client_id: ids.get(i.client_id)!, related_item_id: null, related_item_client_id: ids.get(i.related_item_client_id ?? '') ?? null,
        rel_x: i.rel_x * scaleX, rel_y: i.rel_y * scaleY,
        // Stretching would distort a sticker and move the words of a text.
        ...(i.type === PHOTO || i.type === BOX ? { rel_width: i.rel_width * scaleX, rel_height: i.rel_height * scaleY } : {}),
        ...(i.type === PHOTO ? { photo: null } : {}),
      })),
  );

  const photos = photosOn(project, pages);
  const slots = slotsOf(fresh.flat());
  if (photos.length > slots.length) {
    throw new McpToolError(`mixbook-mcp: this layout has ${slots.length} photo slots, and there are ${photos.length} photos to keep.`, { hint: 'mixbook_search_layouts finds layouts with enough slots. Nothing was changed.' });
  }
  for (const [slot, photo] of dealPhotos(slots, photos)) {
    for (const half of fresh.flat().filter((i) => i === slot || i.client_id === slot.related_item_client_id)) Object.assign(half, { photo: { id: photo.id }, ...fillSlot(half, photo) });
  }

  const words = textsOn(pages).sort(byWeight);
  const boxes = fresh.flat().filter((i) => i.type === TEXT).sort(byWeight);
  const moved = new Set<Item>();
  for (const [at, box] of boxes.entries()) {
    const text = words[at];
    if (!text) {
      box.text_document ??= { doc: '<p></p>', flow: [] };
      continue;
    }
    // An empty box has no look of its own.
    const style = readStyle((wordsOf(box) ? box : text).text_document!.doc);
    const typed = wordsOf(text);
    try {
      box.text_document = fitText(typed, style, await measure(style, typed), { width: box.rel_width, height: box.rel_height }).document;
      moved.add(text);
    } catch {
      // Too long for the box or not in its font: it stays where it was, and the box stays empty.
      box.text_document = { doc: '<p></p>', flow: [] };
    }
  }

  const keeps = (i: Item) => (i.type === TEXT ? isFilledIn(i) || (Boolean(wordsOf(i)) && !moved.has(i)) : i.type !== PHOTO && i.type !== BOX);
  const backgrounds = new Map<Page, Background>();
  layout.pages.forEach(({ background }, at) => {
    const target = pages[at]!;
    const picture = background?.background;
    if (background) backgrounds.set(target, newBackground(project, target, picture ? { picture, alpha: background.background_alpha as number, flipped: Boolean(background.is_flipped) } : { color: background.style?.fill_color ?? 0xffffff }));
  });
  const onPhotos: string[] = [];
  const lists = pages.map((p, at): [Page, Item[]] => {
    const items = [...fresh[at]!, ...own[at]!.filter(keeps)];
    const on = (text: Item, list: Item[]) => list.some((i) => i.type === PHOTO && overlap(i, text));
    for (const text of items.filter((i) => i.type === TEXT && own[at]!.includes(i) && !isFilledIn(i) && on(i, items))) {
      // Words made for a photo may have a color that does not show next to it.
      const spot = on(text, own[at]!) || text.rotation ? undefined : freeSpot(text, items.filter((i) => i !== text), page);
      if (spot) items[items.indexOf(text)] = { ...text, ...spot, id: null, related_item_client_id: null };
      else onPhotos.push(wordsOf(text));
    }
    return [p, items];
  });
  return {
    lists: new Map(lists),
    onPhotos,
    backgrounds,
    samples: boxes.slice(words.length).map(wordsOf).filter(Boolean),
  };
}

// ── backgrounds and stickers ────────────────────────────────────────────────

/** A background for a page: a picture that fills it, or a color. */
export function newBackground(project: Project, page: Page, look: { picture: Asset; alpha?: number; flipped?: boolean } | { color: number }): Background {
  const { width, height } = sizeOf(project.intended_product.effective_aspect_ratio);
  const old = page.background;
  // The one of a spine is narrower than a page.
  const box = { rel_x: old?.rel_x ?? 0, rel_y: old?.rel_y ?? 0, rel_width: old?.rel_width ?? width + 2 * BLEED, rel_height: old?.rel_height ?? height + 2 * BLEED } as Item;
  const base = { rotation: 0, ...old, ...box, style: old?.style ?? plainStyle(0xffffff, 1), id: old?.id ?? null, client_id: old?.client_id ?? '' };
  if ('color' in look) {
    return { ...base, background: null, background_alpha: 1, is_flipped: false, image_width: 0, image_height: 0, image_offset_x: 0, image_offset_y: 0, image_rotation: 0, style: { ...base.style, fill_color: look.color, fill_alpha: 1 } };
  }
  const { picture, alpha = 1, flipped = false } = look;
  return { ...base, background: picture, background_alpha: alpha, is_flipped: flipped, ...fillSlot(box, picture as Photo) };
}

/** A sticker whose center is at `x` and `y`, where 0 is the left or top edge of the page and 1 the other. `width` is a part of the page's. */
export function newSticker(project: Project, sticker: Asset, { x, y, width, rotation }: { x: number; y: number; width: number; rotation: number }): Item {
  const page = sizeOf(project.intended_product.effective_aspect_ratio);
  const rel_width = width * page.width;
  return {
    id: null, client_id: '', type: STICKER, rel_x: (x - 0.5) * page.width, rel_y: (y - 0.5) * page.height, rel_width, rel_height: (rel_width * sticker.height!) / sticker.width!, rotation,
    is_flipped: false, overflow: true, related_item_id: null, related_item_client_id: null, effects: [], style: plainStyle(0, 0), sticker,
  };
}

/** Where a sticker is, in the terms of `newSticker`. */
export function placeOf(project: Project, { rel_x, rel_y, rel_width, rotation }: Item) {
  const { width, height } = sizeOf(project.intended_product.effective_aspect_ratio);
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return { x: round(rel_x / width + 0.5), y: round(rel_y / height + 0.5), width: round(rel_width / width), rotation: round(rotation ?? 0) };
}
