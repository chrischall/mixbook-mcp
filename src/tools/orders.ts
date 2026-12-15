import type { McpServer } from '@modelcontextprotocol/server';
import { minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import type { MixbookClient } from '../client.js';
import { READ, familyMeta, usd } from './_shared.js';

interface Order {
  id: string;
  createdAt: string;
  deliveredAt: string | null;
  deliveryExpectedAt: string | null;
  totalPriceCents: number;
  currency: { abbreviation: string } | null;
  isCancelled: boolean;
  shoppingCart: { items: Array<{ project: { baseType: string } | null; fullPriceCents: number }> } | null;
}

export function registerOrderTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_list_orders',
    {
      description: 'List the orders placed on the Mixbook account, with their totals and delivery dates. Read-only.',
      inputSchema: z.object({}),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['mixbook orders', 'photo book order'] }),
    },
    async () => {
      const { me } = await client.query<{ me: { orders: Order[] } }>('orders');
      return minifiedResult({
        orders: me.orders.map((o) => ({
          order_id: o.id,
          placed: o.createdAt,
          status: o.isCancelled ? 'canceled' : o.deliveredAt ? 'delivered' : 'not delivered yet',
          ...(o.deliveredAt ? { delivered: o.deliveredAt } : { expected: o.deliveryExpectedAt }),
          total: usd(o.totalPriceCents),
          currency: o.currency?.abbreviation,
          items: (o.shoppingCart?.items ?? []).map((i) => i.project?.baseType.toLowerCase()),
        })),
      });
    },
  );
}
