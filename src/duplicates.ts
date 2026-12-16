// Finding photos that show the same thing. Mixbook's own `is_duplicate` marks only some of the exact copies.
import { inOrder, pageName, type Photo, type Project } from './book.js';

/** Bits that may differ in the 64 of Mixbook's `perceptual_hash`. Copies and second shots from the same spot differ in 0 to 6; from 14 on, so do unrelated photos. */
const SAME_PICTURE = 8;

const bits = (a: string, b: string): number => (BigInt(`0x${a}`) ^ BigInt(`0x${b}`)).toString(2).replaceAll('0', '').length;
const samePicture = (a: Photo, b: Photo): boolean => Boolean(a.perceptual_hash && b.perceptual_hash) && bits(a.perceptual_hash!, b.perceptual_hash!) <= SAME_PICTURE;

/** The pages each photo is on, once for each time it is there. A picture across two pages is there once. */
export function usesOf(project: Project): Map<number, string[][]> {
  const uses = new Map<number, string[][]>();
  const halves = new Map<number, string[]>();
  for (const page of inOrder(project.pages)) {
    for (const item of page.content_items.filter((i) => i.photo)) {
      const first = halves.get(item.related_item_id ?? 0);
      if (first) {
        first.push(pageName(page.position));
        continue;
      }
      const on = [pageName(page.position)];
      halves.set(item.id!, on);
      uses.set(item.photo!.id, [...(uses.get(item.photo!.id) ?? []), on]);
    }
  }
  return uses;
}

/** What someone needs to know of a photo to choose a page for it. Places are in degrees. */
export function describePhoto(photo: Photo, uses: Map<number, string[][]>) {
  const pages = uses.get(photo.id)?.flat();
  const degrees = (text: string | null | undefined) => Math.round(Number(text) * 10_000) / 10_000;
  return {
    photo_id: photo.id,
    ...(photo.name ? { name: photo.name } : {}),
    ...(photo.taken_at ? { taken: photo.taken_at } : {}),
    ...(photo.location_latitude && photo.location_longitude ? { latitude: degrees(photo.location_latitude), longitude: degrees(photo.location_longitude) } : {}),
    ...(pages ? { pages } : {}),
  };
}

export interface Alike {
  samePicture: boolean;
  photos: Photo[];
}

/** Groups of photos that are copies of each other, or were taken within some seconds of the one before. */
export function findAlike(photos: Photo[], seconds: number): Alike[] {
  const byTime = [...photos].sort((a, b) => (a.taken_at ?? '').localeCompare(b.taken_at ?? ''));
  const together = (a: Photo, b: Photo) => Boolean(a.taken_at && b.taken_at) && Math.abs(Date.parse(a.taken_at!) - Date.parse(b.taken_at!)) <= seconds * 1000;
  const groupBy = (alike: (a: Photo, b: Photo) => boolean): Photo[][] => {
    let groups: Photo[][] = [];
    for (const photo of byTime) {
      const near = groups.filter((g) => g.some((other) => alike(photo, other)));
      groups = [...groups.filter((g) => !near.includes(g)), [...near.flat(), photo]];
    }
    return groups.filter((g) => g.length > 1);
  };
  const copies = groupBy(samePicture);
  // One group of copies is not listed again because its photos also have the same time.
  const bursts = seconds === 0 ? [] : groupBy(together).filter((g) => !copies.some((c) => g.every((p) => c.includes(p))));
  return [...copies.map((group) => ({ samePicture: true, photos: group })), ...bursts.map((group) => ({ samePicture: false, photos: group }))];
}
