// What is on the pages of a project, for someone who will change it: the texts, photo slots, stickers and days.
import { inOrder, isText, pageName, photoSlots, type Project } from './book.js';
import { artId } from './design.js';
import { dayPhotosOn, eventsOn } from './calendar.js';
import { readStyle, readText } from './text.js';

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** The texts, photo slots, stickers and days of each page, without the geometry nobody asks for. */
export function outlineBook(project: Project, only?: number[]) {
  const slots = new Set(photoSlots(project));
  return inOrder(project.pages).filter((p) => !only || only.includes(p.position)).flatMap((page) => {
    const texts = page.content_items.filter(isText).map((item) => {
      const doc = item.text_document!.doc;
      const style = readStyle(doc);
      return { item_id: item.id, text: readText(doc), font: style.family, size: Math.round(style.size * 10) / 10 };
    });
    const photo_slots = page.content_items.filter((i) => slots.has(i)).map((item) => ({
      item_id: item.id,
      photo_id: item.photo?.id ?? null,
      shape: round(item.rel_width / item.rel_height),
      ...(item.related_item_id ? { across_two_pages: true } : {}),
    }));
    const stickers = page.content_items.flatMap((i) => (i.sticker ? [{ item_id: i.id, sticker_id: artId(i.sticker) }] : []));
    const events = eventsOn(page).map(({ id, date, name }) => ({ event_id: id, date, name }));
    const day_photos = dayPhotosOn(page);
    if (texts.length + photo_slots.length + stickers.length + events.length + day_photos.length === 0) return [];
    return [{ page: pageName(page.position), texts, photo_slots, ...(stickers.length ? { stickers } : {}), ...(events.length ? { events } : {}), ...(day_photos.length ? { day_photos } : {}) }];
  });
}

/** The words on each page, down the page. */
export const wordsByPage = (project: Project): Map<string, string[]> =>
  new Map(project.pages.map((p) => [pageName(p.position), p.content_items.filter(isText).sort((a, b) => a.rel_y - b.rel_y || a.rel_x - b.rel_x).map((i) => readText(i.text_document!.doc).trim()).filter(Boolean)]));
