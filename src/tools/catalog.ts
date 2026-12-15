import type { McpServer } from '@modelcontextprotocol/server';
import { minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { PRODUCT_TYPES, designsOf, findProduct, productsOf, shapeOf } from '../catalog.js';
import type { MixbookClient } from '../client.js';
import { READ, familyMeta, idArg, pictures, refuse, usd } from './_shared.js';

const MOST_COVERS = 8;
const has = (text: string, words: string): boolean => words.toLowerCase().split(/\s+/).every((w) => text.toLowerCase().includes(w));

export function registerCatalogTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_list_products',
    {
      description:
        'List what Mixbook sells, cheapest first, at the list price before any coupon: photo books, calendars, cards, labels and wall prints ' +
        '(canvas, metal, acrylic, poster). A book has page limits. A card is sold in fixed quantities, and its price is for one. Read-only.',
      inputSchema: z.object({
        type: z.enum(PRODUCT_TYPES).default('book'),
        shape: z.enum(['square', 'landscape', 'portrait']).optional(),
        query: z.string().optional().describe('Words in the name, such as "hardcover", "5 x 7 folded" or "black frame".'),
        limit: z.number().int().min(1).max(100).default(40),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['photo book prices', 'photo book sizes', 'calendar prices', 'holiday card prices', 'canvas print prices'] }),
    },
    async ({ type, shape, query, limit }) => {
      const found = (await productsOf(client))
        .filter((p) => p.type === type && (!shape || shapeOf(p) === shape) && (!query || has(p.name, query)))
        .sort((a, b) => a.priceCents - b.priceCents);
      return minifiedResult({
        products: found.slice(0, limit).map((p) => ({
          product_id: p.id,
          name: p.name,
          shape: shapeOf(p),
          price_usd: usd(p.priceCents),
          ...(p.pages ? { pages: `${p.pages.min} to ${p.pages.max}`, pages_included: p.pages.included, extra_page_usd: usd(p.pages.extraCents) } : {}),
          ...(p.tiers ? { smallest_quantity: p.tiers[0]!.quantity, largest_quantity: p.tiers.at(-1)!.quantity, price_at_largest_usd: usd(p.tiers.at(-1)!.unitPriceCents) } : {}),
        })),
        matches: found.length,
      });
    },
  );

  server.registerTool(
    'mixbook_search_themes',
    {
      description:
        'Find designs for a photo book, calendar, card, label or wall print, best sellers first, by name and category. With no query or ' +
        'category it also lists the categories. Pass a template_id to mixbook_create_project. Read-only.',
      inputSchema: z.object({
        type: z.enum(PRODUCT_TYPES).default('book').describe('Not needed with a product_id.'),
        product_id: idArg.optional().describe('Only designs that fit this product, from mixbook_list_products.'),
        query: z.string().optional().describe('Words in the theme name.'),
        category: z.string().optional().describe('A category name or part of one, such as "travel" or "wedding". Books, calendars and cards have them.'),
        limit: z.number().int().min(1).max(50).default(15),
        show_covers: z.boolean().default(false).describe(`Also return pictures of the first ${MOST_COVERS} covers, in the same order.`),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['photo book themes', 'book designs', 'card designs', 'calendar designs'] }),
    },
    async ({ type, product_id, query, category, limit, show_covers }) => {
      const [product, products, designs] = await Promise.all([product_id === undefined ? undefined : findProduct(client, product_id), productsOf(client), designsOf(client)]);
      const kind = product?.type ?? type;
      const groups = new Set(product ? [product.group] : products.filter((p) => p.type === kind).map((p) => p.group));
      const categories = designs.categories(kind);
      const within = category === undefined ? undefined : categories.filter((c) => has(c.name, category));
      if (within?.length === 0) {
        throw refuse(`no ${kind} category matches "${category}"`, categories.length ? `Use one of: ${categories.map((c) => c.name).join(', ')}.` : 'This kind of product has no categories: leave it out.');
      }
      const found = designs.templates
        .filter((t) => groups.has(t.productGroupId) && (!query || has(t.theme, query)))
        .filter((t) => !within || within.some((c) => t.tagGroupIds.includes(c.id)))
        .sort((a, b) => a.bestSellersRank - b.bestSellersRank);
      const shown = found.slice(0, limit);
      const result = minifiedResult({
        themes: shown.map((t) => ({ template_id: t.id, theme: t.theme, ...(t.pageCount ? { pages: t.pageCount } : {}), ...(t.photoCount ? { photos: t.photoCount } : {}) })),
        matches: found.length,
        ...(query || category || categories.length === 0 ? {} : { categories: categories.map((c) => c.name) }),
      });
      if (!show_covers) return result;
      return { ...result, content: [...result.content, ...(await pictures(client, shown.slice(0, MOST_COVERS).map((t) => t.frontCoverUrl)))] };
    },
  );
}
