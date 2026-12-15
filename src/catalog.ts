import type { MixbookClient } from './client.js';
import { McpToolError } from '@chrischall/mcp-utils';

/** Everything Mixbook sells that can be made from a design, by the name its GraphQL has for the list. */
const LISTS = {
  book: 'books',
  calendar: 'calendars',
  card: 'cards',
  canvas: 'canvasPrints',
  metal: 'metalPrints',
  acrylic: 'acrylicPrints',
  poster: 'posterPrints',
  label: 'labels',
} as const;
export type ProductType = keyof typeof LISTS;
export const PRODUCT_TYPES = Object.keys(LISTS) as [ProductType, ...ProductType[]];

interface RawProduct {
  id: string;
  isAvailable: boolean;
  isOutOfStock: boolean;
  basePriceCents: number;
  productGroupId: string;
  size: { width: number; height: number };
  descriptiveName?: string;
  cover?: { name: string };
  paperType?: { marketingName: string } | null;
  basePricePageCount?: number;
  extraPagePriceCents?: number;
  minPageCount?: number;
  maxPageCount?: number;
  pricing?: { tiers: Array<{ quantity: number; unitPriceCents: number }> };
  trimType?: { name: string } | null;
  foilType?: { name: string } | null;
  foldOrientation?: string | null;
  isMagnet?: boolean;
}

export interface Product {
  id: string;
  type: ProductType;
  name: string;
  size: { width: number; height: number };
  /** A design fits every product of its own group. */
  group: string;
  priceCents: number;
  /** Books only. */
  pages?: { min: number; max: number; included: number; extraCents: number };
  /** The quantities a card is sold in, smallest first, with the price of one. Everything else is sold one by one. */
  tiers?: Array<{ quantity: number; unitPriceCents: number }>;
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

export const shapeOf = ({ size }: Product): string => (size.width === size.height ? 'square' : size.width > size.height ? 'landscape' : 'portrait');

function kindOf(type: ProductType, p: RawProduct): string {
  const paper = p.paperType?.marketingName;
  if (type === 'book') return `${p.cover!.name}, ${paper}`;
  if (type === 'calendar') return `${p.descriptiveName} Calendar`;
  if (type === 'canvas') return `Canvas Print, ${p.descriptiveName}`;
  if (type !== 'card') return p.descriptiveName!;
  const foil = p.foilType?.name;
  const parts = [`${p.foldOrientation ? 'Folded' : 'Flat'} Card`, paper, p.trimType && `${p.trimType.name} corners`, foil && foil !== 'No Foil' && `${foil} foil`, p.isMagnet && 'magnet'];
  return parts.filter(Boolean).join(', ');
}

function read(type: ProductType, p: RawProduct): Product {
  const tiers = p.pricing && [...p.pricing.tiers].sort((a, b) => a.quantity - b.quantity);
  return {
    id: p.id,
    type,
    name: `${p.size.width} x ${p.size.height} in ${kindOf(type, p)}`,
    size: p.size,
    group: p.productGroupId,
    priceCents: tiers?.[0]?.unitPriceCents ?? p.basePriceCents,
    ...(type === 'book' ? { pages: { min: p.minPageCount!, max: p.maxPageCount!, included: p.basePricePageCount!, extraCents: p.extraPagePriceCents! } } : {}),
    ...(tiers?.length ? { tiers } : {}),
  };
}

/** What Mixbook sells now. */
export async function productsOf(client: MixbookClient): Promise<Product[]> {
  const { products } = await client.cached<{ products: Record<string, RawProduct[]> }>('products');
  return PRODUCT_TYPES.flatMap((type) => products[LISTS[type]]!.filter((p) => p.isAvailable && !p.isOutOfStock).map((p) => read(type, p)));
}

export async function findProduct(client: MixbookClient, id: string): Promise<Product> {
  const product = (await productsOf(client)).find((p) => p.id === id);
  if (!product) throw new McpToolError(`mixbook-mcp: Mixbook sells nothing with product_id ${id} now.`, { hint: 'mixbook_list_products has the ids.' });
  return product;
}

/** The designs, and the categories that books, calendars and cards have. */
export async function designsOf(client: MixbookClient) {
  const data = await client.cached<{
    themes: Array<{ name: string; templates: Array<Omit<Template, 'theme'>> }>;
    tagGroups: Record<string, Array<{ id: string; name: string }>>;
  }>('themes');
  return {
    categories: (type: ProductType) => (data.tagGroups[LISTS[type]] ?? []).map((g) => ({ id: g.id, name: g.name.trim() })),
    templates: data.themes.flatMap((theme) => theme.templates.map((t): Template => ({ ...t, theme: theme.name }))),
  };
}
