import type { McpServer } from '@modelcontextprotocol/server';
import { minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { bookThemes, books, shapeOf } from '../catalog.js';
import type { MixbookClient } from '../client.js';
import { READ, familyMeta, idArg, pictures, refuse, usd } from './_shared.js';

const MOST_COVERS = 8;

export function registerCatalogTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_list_books',
    {
      description: "List the photo books Mixbook sells: size, cover, paper, page limits and list price before any coupon. Read-only.",
      inputSchema: z.object({ shape: z.enum(['square', 'landscape', 'portrait']).optional() }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['photo book prices', 'photo book sizes'] }),
    },
    async ({ shape }) =>
      minifiedResult({
        books: (await books(client))
          .filter((b) => !shape || shapeOf(b) === shape)
          .sort((a, b) => a.basePriceCents - b.basePriceCents)
          .map((b) => ({
            product_id: b.id,
            shape: shapeOf(b),
            inches: `${b.size.width} x ${b.size.height}`,
            cover: b.cover.name,
            paper: b.paperType.marketingName,
            price_usd: usd(b.basePriceCents),
            pages_included: b.basePricePageCount,
            extra_page_usd: usd(b.extraPagePriceCents),
            pages: `${b.minPageCount} to ${b.maxPageCount}`,
          })),
      }),
  );

  server.registerTool(
    'mixbook_search_themes',
    {
      description:
        'Find photo book designs, best sellers first, by name and category. With no arguments it also lists the categories. ' +
        'Pass a template_id to mixbook_create_book. Read-only.',
      inputSchema: z.object({
        query: z.string().optional().describe('Words in the theme name.'),
        category: z.string().optional().describe('A category name or part of one, such as "travel" or "wedding".'),
        product_id: idArg.optional().describe('Only designs that fit this book, from mixbook_list_books.'),
        limit: z.number().int().min(1).max(50).default(15),
        show_covers: z.boolean().default(false).describe(`Also return pictures of the first ${MOST_COVERS} covers, in the same order.`),
      }),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['photo book themes', 'book designs'] }),
    },
    async ({ query, category, product_id, limit, show_covers }) => {
      const { categories, templates } = await bookThemes(client);
      const has = (text: string, part: string) => text.toLowerCase().includes(part.trim().toLowerCase());
      const within = category === undefined ? undefined : categories.filter((c) => has(c.name, category));
      if (within?.length === 0) throw refuse(`no book category matches "${category}"`, `Use one of: ${categories.map((c) => c.name).join(', ')}.`);
      let group: string | undefined;
      if (product_id !== undefined) {
        group = (await books(client)).find((b) => b.id === product_id)?.productGroupId;
        if (!group) throw refuse(`Mixbook sells no photo book with product_id ${product_id}`, 'mixbook_list_books has the ids.');
      }
      const found = templates
        .filter((t) => (!query || has(t.theme, query)) && (!group || t.productGroupId === group))
        .filter((t) => !within || within.some((c) => t.tagGroupIds.includes(c.id)))
        .sort((a, b) => a.bestSellersRank - b.bestSellersRank);
      const shown = found.slice(0, limit);
      const result = minifiedResult({
        themes: shown.map((t) => ({ template_id: t.id, theme: t.theme, pages: t.pageCount, photos: t.photoCount })),
        matches: found.length,
        ...(query || category || product_id !== undefined ? {} : { categories: categories.map((c) => c.name) }),
      });
      if (!show_covers) return result;
      return { ...result, content: [...result.content, ...(await pictures(client, shown.slice(0, MOST_COVERS).map((t) => t.frontCoverUrl)))] };
    },
  );
}
