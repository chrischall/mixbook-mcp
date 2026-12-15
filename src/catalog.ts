import type { MixbookClient } from './client.js';

export interface BookProduct {
  id: string;
  isAvailable: boolean;
  isOutOfStock: boolean;
  basePriceCents: number;
  basePricePageCount: number;
  extraPagePriceCents: number;
  minPageCount: number;
  maxPageCount: number;
  /** A theme template fits every book of its own group (square, portrait or landscape). */
  productGroupId: string;
  cover: { name: string };
  size: { width: number; height: number };
  paperType: { marketingName: string };
}

export interface Template {
  id: string;
  theme: string;
  pageCount: number;
  photoCount: number;
  frontCoverUrl: string | null;
  /** 1 sells best. */
  bestSellersRank: number;
  tagGroupIds: string[];
  productGroupId: string;
}

export async function books(client: MixbookClient): Promise<BookProduct[]> {
  const { products } = await client.cached<{ products: { books: BookProduct[] } }>('books');
  return products.books.filter((b) => b.isAvailable && !b.isOutOfStock);
}

export const shapeOf = ({ size }: BookProduct): string => (size.width === size.height ? 'square' : size.width > size.height ? 'landscape' : 'portrait');
export const bookName = (b: BookProduct): string => `${b.size.width} x ${b.size.height} in ${b.cover.name}, ${b.paperType.marketingName}`;

/** The book themes and the categories they are in. */
export async function bookThemes(client: MixbookClient) {
  const data = await client.cached<{
    themes: Array<{ name: string; templates: Array<Omit<Template, 'theme'>> }>;
    tagGroups: { books: Array<{ id: string; name: string }> };
  }>('themes');
  const categories = data.tagGroups.books.map((g) => ({ id: g.id, name: g.name.trim() }));
  const ids = new Set(categories.map((c) => c.id));
  const templates = data.themes.flatMap((theme) =>
    theme.templates.filter((t) => t.tagGroupIds.some((id) => ids.has(id))).map((t): Template => ({ ...t, theme: theme.name })),
  );
  return { categories, templates };
}
