import type { FontLibrary } from './fonts.js';
import { toPng } from './png.js';

const CELL = 240;
const LABEL = 30;
const LABEL_STYLE = { family: 'Futura', weight: 700, italic: false, size: 18, color: '#000000', lineHeight: 1, align: 'left' } as const;

/** Pictures side by side, numbered from `first`, so that one can be chosen. Each is a data: address, or undefined if it did not load. `wide` ones are of two pages, and `size` is the height of one in pixels. */
export async function contactSheet(fonts: FontLibrary, pictures: Array<string | undefined>, { wide = false, size = CELL, first = 1 } = {}): Promise<Uint8Array> {
  const columns = Math.min(wide ? 2 : 4, pictures.length);
  const cell = wide ? 2 * size : size;
  const [width, height] = [columns * cell, Math.ceil(pictures.length / columns) * (size + LABEL)];
  const cells = await Promise.all(
    pictures.map(async (picture, i) => {
      const { path } = await fonts.outline(LABEL_STYLE, String(first + i));
      const shown = picture ? `<image href="${picture}" x="6" y="${LABEL}" width="${cell - 12}" height="${size - 6}"/>` : '';
      return `<g transform="translate(${(i % columns) * cell} ${Math.floor(i / columns) * (size + LABEL)})">${shown}<path transform="translate(6 ${LABEL - 7}) scale(22)" d="${path}"/></g>`;
    }),
  );
  return toPng(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#e6e6e6"/>${cells.join('')}</svg>`, Math.max(width, height));
}
