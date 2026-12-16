// Laying photos out on a page, whole and in order, with a line of words above them.
import { McpToolError } from '@chrischall/mcp-utils';
import { fillSlot, findPage, isText, otherHalf, pageName, type Item, type Page, type Photo, type Project } from './book.js';
import { plainStyle } from './calendar.js';
import { BOX, PHOTO, TEXT, isFilledIn, pagesFor, sizeOf, textsOn } from './design.js';
import { fitText, readStyle, readText, tidyText, type FontMetrics, type TextStyle } from './text.js';

/** More would be too small to see, and would take long to work out. */
export const MOST_PHOTOS = 8;
/** All in page units. */
const GAP = 0.014;
const MARGIN = 0.05;
const CAPTION_HEIGHT = 0.125;
const CAPTION_GAP = 0.01;
/** In points. A title taken over from a cover would be too large. */
const LARGEST_CAPTION = 28;
const PLAIN_CAPTION = 24;
/** What WCAG asks of large text. */
const LEAST_CONTRAST = 3;

type Box = Pick<Item, 'rel_x' | 'rel_y' | 'rel_width' | 'rel_height'>;

/** Photos beside or above each other. Its height is `a` times its width, plus `b` for the gaps. */
interface Group {
  a: number;
  b: number;
  row: boolean;
  /** None for a single photo. */
  parts: Group[];
}

function join(parts: Group[], row: boolean): Group {
  const sum = (of: (g: Group) => number) => parts.reduce((total, g) => total + of(g), 0);
  const gaps = GAP * (parts.length - 1);
  if (!row) return { a: sum((g) => g.a), b: sum((g) => g.b) + gaps, row, parts };
  const across = sum((g) => 1 / g.a);
  return { a: 1 / across, b: (sum((g) => g.b / g.a) - gaps) / across, row, parts };
}

/** Every way to divide the photos into rows of columns of rows, in their order. */
function groups(photos: Photo[]): Group[] {
  const known = new Map<string, Group[]>();
  /** One photo, or two or more parts beside each other (`row`) or above each other. */
  const within = (from: number, to: number, row: boolean): Group[] => {
    if (to - from === 1) return [{ a: photos[from]!.height / photos[from]!.width, b: 0, row, parts: [] }];
    const key = `${from} ${to} ${row}`;
    const found = known.get(key) ?? divide(from, to, row).map((parts) => join(parts, row));
    known.set(key, found);
    return found;
  };
  /** The parts of a row are columns, and the other way around. */
  const divide = (from: number, to: number, row: boolean, whole = true): Group[][] =>
    Array.from({ length: to - from - Number(whole) }, (_, i) => from + i + 1).flatMap((end) => {
      const rests = end === to ? [[]] : divide(end, to, row, false);
      return within(from, end, !row).flatMap((head) => rests.map((rest) => [head, ...rest]));
    });
  return photos.length === 1 ? within(0, 1, true) : [...within(0, photos.length, true), ...within(0, photos.length, false)];
}

function place(group: Group, left: number, top: number, width: number, height: number): Box[] {
  if (group.parts.length === 0) return [{ rel_x: left + width / 2, rel_y: top + height / 2, rel_width: width, rel_height: height }];
  return group.parts.flatMap((part) => {
    const size = group.row ? { width: (height - part.b) / part.a, height } : { width, height: width * part.a + part.b };
    const boxes = place(part, left, top, size.width, size.height);
    if (group.row) left += size.width + GAP;
    else top += size.height + GAP;
    return boxes;
  });
}

/** A box for each photo, in its own shape, so that the photos are as large as they can be without one being tiny. */
export function arrange(photos: Photo[], area: Box): Box[] {
  let best: { score: number; boxes: Box[] } = { score: -1, boxes: [] };
  for (const group of groups(photos)) {
    const width = Math.min(area.rel_width, (area.rel_height - group.b) / group.a);
    const height = width * group.a + group.b;
    const boxes = place(group, area.rel_x - width / 2, area.rel_y - height / 2, width, height);
    // The root makes a small photo count for more than the same space added to a large one.
    const score = boxes.some((b) => b.rel_width <= 0) ? -1 : boxes.reduce((sum, b) => sum + Math.sqrt(b.rel_width * b.rel_height), 0);
    if (score > best.score) best = { score, boxes };
  }
  return best.boxes;
}

const plainItem = (type: string, box: Box): Item => ({
  id: null, client_id: '', type, ...box, rotation: 0, alpha: 1, overflow: false, related_item_id: null, related_item_client_id: null, style: plainStyle(0, 0),
});

const photoItem = (photo: Photo, box: Box): Item => {
  const slot = plainItem(PHOTO, box);
  return { ...slot, is_flipped: false, border_radius: 0, effects: [], photo: { id: photo.id }, ...fillSlot(slot, photo) };
};

/** How bright a color is to the eye, from 0 to 1, as WCAG defines it. */
function brightness(rgb: number): number {
  const [r, g, b] = [16, 8, 0].map((shift) => {
    const part = ((rgb >> shift) & 255) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The color of words for a page. Words that were on a photo are often white, and would not show beside it. */
function visible(color: string, { background }: Page): string {
  if (background?.background) return color; // a picture: what shows on it is not known here
  const { fill_color = 0xffffff, fill_alpha = 1 } = background?.style ?? {};
  const under = brightness(fill_alpha ? fill_color : 0xffffff);
  const words = brightness(parseInt(color.slice(1), 16));
  const contrast = (Math.max(words, under) + 0.05) / (Math.min(words, under) + 0.05);
  return contrast >= LEAST_CONTRAST ? color : under > 0.18 ? '#000000' : '#ffffff';
}

/** How a caption looks: like the words of the page, or else those of another page inside. */
function captionStyle(project: Project, page: Page): TextStyle {
  const [text] = [page, ...project.pages.filter((p) => p.position > 0)].flatMap((p) => textsOn([p]));
  const style = readStyle(text?.text_document!.doc ?? '');
  return { ...style, size: text ? Math.min(style.size, LARGEST_CAPTION) : PLAIN_CAPTION, color: visible(style.color, page), align: 'center' };
}

export interface WantedPage {
  page: string;
  photo_ids: string[];
  /** Left out, the words of the page stay as its caption. */
  caption?: string;
}

export interface ArrangedPage {
  page: Page;
  photos: Photo[];
  caption: string;
  items: Item[];
}

/** New contents for some pages: the photos, whole, and a caption. Stickers stay, under the photos. */
export async function arrangePages(project: Project, wanted: WantedPage[], measure: (style: TextStyle, text: string) => Promise<FontMetrics>): Promise<ArrangedPage[]> {
  const targets = wanted.map((w) => pagesFor(project, findPage(project, w.page), false)[0]!);
  const stop = (message: string, hint: string) => new McpToolError(`mixbook-mcp: ${message}`, { hint: `${hint} Nothing was changed.` });
  for (const [i, page] of targets.entries()) {
    const name = pageName(page.position);
    if (targets.indexOf(page) < i) throw stop(`${name} is in the list twice.`, 'Give each page once.');
    if (new Set(wanted[i]!.photo_ids).size < wanted[i]!.photo_ids.length) throw stop(`${name} has the same photo twice.`, 'Give each photo once.');
    for (const item of page.content_items) {
      const half = otherHalf(project, item);
      const beside = half && project.pages.find((p) => p.content_items.includes(half))!;
      if (beside && !targets.includes(beside)) throw stop(`${name} has half of a picture that goes across two pages.`, `Arrange ${pageName(beside.position)} in the same call.`);
    }
  }
  const { width, height } = sizeOf(project.intended_product.effective_aspect_ratio);
  const inside = { width: width - 2 * MARGIN, height: height - 2 * MARGIN };
  return Promise.all(
    targets.map(async (page, i): Promise<ArrangedPage> => {
      const photos = wanted[i]!.photo_ids.map((id) => {
        const photo = project.photos.find((p) => String(p.id) === id);
        if (!photo) throw stop(`this project has no photo ${id}.`, 'mixbook_add_photos adds one that is on the account.');
        return photo;
      });
      const own = textsOn([page]).sort((a, b) => a.rel_y - b.rel_y || a.rel_x - b.rel_x).map((t) => readText(t.text_document!.doc).trim());
      const caption = tidyText(wanted[i]!.caption ?? own.join('\n')).trim();
      const taken = caption ? CAPTION_HEIGHT + CAPTION_GAP : 0;
      const boxes = arrange(photos, { rel_x: 0, rel_y: taken / 2, rel_width: inside.width, rel_height: inside.height - taken });
      const words: Item[] = [];
      if (caption) {
        const text = plainItem(TEXT, { rel_x: 0, rel_y: (CAPTION_HEIGHT - inside.height) / 2, rel_width: inside.width, rel_height: CAPTION_HEIGHT });
        const style = captionStyle(project, page);
        words.push({ ...text, text_document: fitText(caption, style, await measure(style, caption), { width: text.rel_width, height: text.rel_height }).document });
      }
      const kept = page.content_items.filter((item) => item.type !== PHOTO && item.type !== BOX && (item.type !== TEXT || (isText(item) && isFilledIn(item))));
      return { page, photos, caption, items: [...kept, ...photos.map((photo, at) => photoItem(photo, boxes[at]!)), ...words] };
    }),
  );
}
