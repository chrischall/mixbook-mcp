import { describe, expect, it } from 'vitest';
import { MOST_PHOTOS, arrange } from '../src/arrange.js';
import type { Photo } from '../src/book.js';

const wide = (id: number): Photo => ({ id, width: 3000, height: 2000 });
const tall = (id: number): Photo => ({ id, width: 2000, height: 3000 });
const AREA = { rel_x: 0, rel_y: 0, rel_width: 0.9, rel_height: 0.9 };

describe('arrange', () => {
  const sets: Array<[string, Photo[]]> = [
    ['one wide photo', [wide(1)]],
    ['one tall photo', [tall(1)]],
    ['a pair', [wide(1), wide(2)]],
    ['a mix', [wide(1), tall(2), tall(3)]],
    ['a panorama among others', [{ id: 1, width: 9000, height: 1500 }, tall(2), wide(3), wide(4)]],
    ['as many as fit', Array.from({ length: MOST_PHOTOS }, (_, i) => (i % 3 ? wide(i) : tall(i)))],
  ];
  it.each(sets)('shows all of %s, inside the area and apart from each other', (_name, photos) => {
    const boxes = arrange(photos, AREA);
    expect(boxes).toHaveLength(photos.length);
    boxes.forEach((b, i) => {
      expect(b.rel_width / b.rel_height).toBeCloseTo(photos[i]!.width / photos[i]!.height, 5);
      expect(b.rel_width).toBeGreaterThan(0.05);
      expect(Math.abs(b.rel_x) + b.rel_width / 2).toBeLessThan(0.4501);
      expect(Math.abs(b.rel_y) + b.rel_height / 2).toBeLessThan(0.4501);
      for (const c of boxes.slice(i + 1)) {
        const apart = Math.max(Math.abs(b.rel_x - c.rel_x) - (b.rel_width + c.rel_width) / 2, Math.abs(b.rel_y - c.rel_y) - (b.rel_height + c.rel_height) / 2);
        expect(apart).toBeGreaterThan(0.0139);
      }
    });
  });

  it('uses the space: wide photos go on top of each other and tall ones side by side', () => {
    const [a, b] = arrange([wide(1), wide(2)], AREA);
    expect([a!.rel_x, b!.rel_x]).toEqual([expect.closeTo(0), expect.closeTo(0)]);
    expect(a!.rel_y).toBeLessThan(b!.rel_y);
    const [c, d] = arrange([tall(1), tall(2)], AREA);
    expect([c!.rel_y, d!.rel_y]).toEqual([expect.closeTo(0), expect.closeTo(0)]);
    expect(c!.rel_x).toBeLessThan(d!.rel_x);
  });

  it('puts them around the middle of the area', () => {
    const [only] = arrange([wide(1)], { ...AREA, rel_x: 0.1, rel_y: 0.2 });
    expect(only).toMatchObject({ rel_x: expect.closeTo(0.1), rel_y: expect.closeTo(0.2), rel_width: expect.closeTo(0.9) });
  });
});
