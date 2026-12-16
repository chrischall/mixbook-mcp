import type { McpServer } from '@modelcontextprotocol/server';
import { confirmTokenParam, confirmWrite, minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import { insidePages, photoSlots } from '../book.js';
import { findProduct, type Product } from '../catalog.js';
import type { MixbookClient } from '../client.js';
import { ENVELOPE_COLORS, ENVELOPE_FONTS, addressesOf, envelopeFor, isPrinted } from '../envelopes.js';
import { CONFIRMED, DESTROY, EDIT, READ, familyMeta, idArg, projectId, refuse, usd } from './_shared.js';

// The cart, up to the total. Checkout, payment and ordering are not in src/api.ts, so nothing here can reach them.

interface Cart {
  items: Array<{
    id: number;
    product_id: number;
    project: { id: number; name: string; pages_count: number };
    quantity: number;
    total_price_cents: number;
    discounted_price_cents: number;
    /** The envelopes of a card. Their price is not in the card's. */
    sub_items?: Array<{ product_id: number; quantity: number; total_price_cents: number }> | null;
  }>;
  shipping?: {
    country?: string | null;
    postal_code?: string | null;
    options: Array<{ id: number; name: string; is_selected: boolean; expected_delivery_phrase: string; price_cents: number }>;
  } | null;
  coupon?: { code: string; amount_cents: number; errors: unknown[] } | null;
  bill?: { subtotal_cents: number; shipping_cents: number; total_cents: number; currency: string; tax?: { amount_cents: number } | null } | null;
}

const envelopesArg = z.object({
  recipient_ids: z.array(idArg).max(250).default([]).describe('One address_id for each printed envelope, at most one for each card.'),
  return_address_id: idArg.optional().describe('Printed on the envelopes of the recipients, or on all of them when there are no recipient_ids.'),
  font: z.enum(ENVELOPE_FONTS).default(ENVELOPE_FONTS[0]),
  color: z.enum(ENVELOPE_COLORS).default(ENVELOPE_COLORS[0]),
});

/** What the cart is sent for the envelopes of a card, and what the user is asked about them. Mixbook checks none of it. */
async function planEnvelopes(client: MixbookClient, product: Product, quantity: number, wanted: z.output<typeof envelopesArg>) {
  if (product.type !== 'card') throw refuse('only cards come with envelopes', 'Leave envelopes out.');
  const { recipient_ids, return_address_id, font, color } = wanted;
  const printed = recipient_ids.length > 0 || return_address_id !== undefined;
  const envelope = await envelopeFor(client, product.size, printed);
  if (!envelope) throw refuse(`Mixbook has no ${printed ? 'printed' : 'blank'} envelope for the ${product.name} now`, 'Leave envelopes out.');
  if (!printed) return { body: { product_id: envelope.id }, asked: { printed_envelopes: 0 } };

  const { recipients, own } = await addressesOf(client);
  const find = (id: string) => [...recipients, ...own].find((a) => String(a.id) === id);
  const missing = [...recipient_ids, ...(return_address_id ? [return_address_id] : [])].filter((id) => !find(id));
  if (missing.length) throw refuse(`there is no address ${missing.join(', ')}`, 'mixbook_list_addresses has the ids, and mixbook_add_address saves a new one.');
  if (new Set(recipient_ids).size < recipient_ids.length) throw refuse('the list has the same recipient twice', 'Give each address_id once.');
  if (recipient_ids.length > quantity) throw refuse(`there are ${recipient_ids.length} recipients and only ${quantity} cards`, 'Raise the quantity.');
  const count = recipient_ids.length || quantity;
  return {
    body: {
      product_id: envelope.id,
      styles: { font: { family_name: font, color }, format: 'Standard' },
      ...(return_address_id ? { return_address_enabled: 'on', return_address_id: Number(return_address_id) } : {}),
      ...(recipient_ids.length ? { recipient_address_enabled: 'on', recipient_address_ids: recipient_ids.map(Number) } : {}),
    },
    asked: {
      printed_envelopes: count,
      envelopes_usd: usd(count * envelope.base_price_cents),
      ...(recipient_ids.length ? { recipients: recipient_ids.map((id) => find(id)!.full_name) } : {}),
      ...(return_address_id ? { return_address: find(return_address_id)!.full_name } : {}),
      ...(count < quantity ? { note: `${quantity - count} cards get a blank envelope, without a return address.` } : {}),
    },
  };
}

function printedEnvelopes({ sub_items }: Cart['items'][number]) {
  const printed = (sub_items ?? []).filter((s) => isPrinted(s.product_id) && s.quantity > 0);
  const sum = (key: 'quantity' | 'total_price_cents') => printed.reduce((total, s) => total + s[key], 0);
  return printed.length ? { printed_envelopes: sum('quantity'), printed_envelopes_usd: usd(sum('total_price_cents')) } : {};
}

const NOT_ORDERED = 'Nothing is ordered. This server cannot check out; do that on mixbook.com.';

/** The cart, or undefined when there is nothing in it. */
async function readCart(client: MixbookClient): Promise<Cart | undefined> {
  const cart = (await client.call<{ cart?: Cart | null } | null>('cart'))?.cart;
  return cart?.items?.length ? cart : undefined;
}

const describeCart = (cart: Cart | undefined) =>
  cart
    ? {
        items: cart.items.map((i) => ({
          cart_item_id: i.id,
          project_id: i.project.id,
          name: i.project.name,
          product_id: i.product_id,
          quantity: i.quantity,
          price_usd: usd(i.total_price_cents),
          after_coupon_usd: usd(i.discounted_price_cents),
          ...printedEnvelopes(i),
        })),
        coupon: cart.coupon && { code: cart.coupon.code, saves_usd: usd(cart.coupon.amount_cents) },
        ships_to: { zip: cart.shipping?.postal_code ?? null, country: cart.shipping?.country ?? null },
        shipping: (cart.shipping?.options ?? []).map((o) => ({
          shipping_option_id: o.id,
          name: o.name,
          arrives: o.expected_delivery_phrase,
          price_usd: usd(o.price_cents),
          ...(o.is_selected ? { selected: true } : {}),
        })),
        total: cart.bill && {
          items_usd: usd(cart.bill.subtotal_cents),
          shipping_usd: usd(cart.bill.shipping_cents),
          tax_usd: usd(cart.bill.tax?.amount_cents ?? 0),
          total_usd: usd(cart.bill.total_cents),
          currency: cart.bill.currency,
        },
        note: NOT_ORDERED,
      }
    : { items: [], note: 'The cart is empty.' };

async function fullCart(client: MixbookClient): Promise<Cart> {
  const cart = await readCart(client);
  if (!cart) throw refuse('the cart is empty', 'Add a project with mixbook_add_to_cart first.');
  return cart;
}

export function registerCartTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_get_cart',
    {
      description: 'Show the Mixbook cart: items, coupon, shipping choices with arrival dates, tax and total. Read-only; it orders nothing.',
      inputSchema: z.object({}),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['mixbook total', 'how much is my photo book'] }),
    },
    async () => minifiedResult(describeCart(await readCart(client))),
  );

  server.registerTool(
    'mixbook_add_to_cart',
    {
      description: `Put a project in the Mixbook cart, or change the quantity of one that is in it, and show the total. This never orders or pays. ${CONFIRMED}`,
      inputSchema: z.object({
        project_id: projectId,
        quantity: z.number().int().min(1).max(1000).default(1).describe('How many copies. Cards are sold only in the quantities of their price list, such as 25.'),
        envelopes: envelopesArg.optional().describe('Cards only, at extra cost: print addresses on the envelopes. {} goes back to blank ones. Left out, a card that is in the cart keeps what it has.'),
        confirmToken: confirmTokenParam,
      }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['price my photo book', 'price my cards'] }),
    },
    async ({ project_id, quantity, envelopes, confirmToken }, ctx) => {
      const [project, cart] = await Promise.all([client.project(project_id), readCart(client)]);
      const product = await findProduct(client, String(project.intended_product.id));
      // Mixbook's cart takes any quantity, and a book of any length, even ones it does not print.
      const pages = insidePages(project).length;
      if (product.pages && (pages < product.pages.min || pages > product.pages.max)) {
        throw refuse(`this book has ${pages} pages, and the ${product.name} takes ${product.pages.min} to ${product.pages.max}`, 'Change the number of pages on mixbook.com.');
      }
      if (product.tiers && !product.tiers.some((t) => t.quantity === quantity)) {
        throw refuse(`Mixbook does not sell ${quantity} of the ${product.name}`, `It sells these quantities: ${product.tiers.map((t) => t.quantity).join(', ')}.`);
      }
      const plan = envelopes && (await planEnvelopes(client, product, quantity, envelopes));
      const held = cart?.items.find((i) => String(i.project.id) === project_id);
      const empty = photoSlots(project).filter((s) => !s.photo).length;
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_add_to_cart',
        action: 'mixbook.cart.set',
        summary: `${held ? `Change "${project.name}" in the cart from ${held.quantity} to ${quantity}` : `Put ${quantity} x "${project.name}" in the Mixbook cart`}`,
        account: undefined,
        target: `${project_id}@${project.modified_at}`,
        payload: { project_id, quantity, product: product.name, pages, ...(empty ? { empty_photo_slots: empty } : {}), ...plan?.asked },
        confirmToken,
      });
      if (gate) return gate;
      await client.call('syncCartItem', {
        body: { project_id: project.id, product_id: project.intended_product.id, quantity, ...(held ? { cart_item_id: held.id } : {}), ...(plan ? { envelope: plan.body } : {}) },
      });
      return minifiedResult(describeCart(await readCart(client)));
    },
  );

  server.registerTool(
    'mixbook_remove_from_cart',
    {
      description: `Take an item out of the Mixbook cart. The project itself stays on the account. ${CONFIRMED}`,
      inputSchema: z.object({ cart_item_id: idArg.describe('From mixbook_get_cart.'), confirmToken: confirmTokenParam }),
      annotations: DESTROY,
      _meta: familyMeta('change', { aliases: ['empty mixbook cart'] }),
    },
    async ({ cart_item_id, confirmToken }, ctx) => {
      const find = (cart: Cart | undefined) => cart?.items.find((i) => String(i.id) === cart_item_id);
      const item = find(await readCart(client));
      if (!item) throw refuse(`cart item ${cart_item_id} is not in the cart`, 'mixbook_get_cart shows what is.');
      const gate = await confirmWrite(ctx, {
        tool: 'mixbook_remove_from_cart',
        action: 'mixbook.cart.remove',
        summary: `Take "${item.project.name}" out of the Mixbook cart`,
        account: undefined,
        target: cart_item_id,
        payload: { cart_item_id, project_id: item.project.id, quantity: item.quantity },
        confirmToken,
      });
      if (gate) return gate;
      await client.call('syncCartItem', { body: { project_id: item.project.id, product_id: item.product_id, quantity: 0, cart_item_id: item.id } });
      const left = await readCart(client);
      if (find(left)) throw refuse('Mixbook said it removed the item, but it is still in the cart', 'Try again.');
      return minifiedResult(describeCart(left));
    },
  );

  server.registerTool(
    'mixbook_set_shipping_method',
    {
      description: 'Choose a shipping method for the cart and show the new total. This orders nothing.',
      inputSchema: z.object({ shipping_option_id: idArg.describe('From mixbook_get_cart.') }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['mixbook shipping'] }),
    },
    async ({ shipping_option_id }) => {
      const options = (await fullCart(client)).shipping?.options ?? [];
      if (!options.some((o) => String(o.id) === shipping_option_id)) {
        throw refuse(`the cart has no shipping option ${shipping_option_id}`, `It has ${options.map((o) => `${o.id} (${o.name})`).join(', ') || 'none'}.`);
      }
      await client.call('cartShippingMethod', { query: { shipping_option_id } });
      return minifiedResult(describeCart(await readCart(client)));
    },
  );

  server.registerTool(
    'mixbook_set_shipping_zip',
    {
      description: 'Set the US ZIP code that the cart works out tax and shipping for, and show the new total. Until an address is chosen at checkout, Mixbook may use another one. This orders nothing.',
      inputSchema: z.object({ zip: z.string().regex(/^\d{5}(-\d{4})?$/).describe('Such as 10001.') }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['mixbook sales tax'] }),
    },
    async ({ zip }) => {
      const before = (await fullCart(client)).shipping?.postal_code;
      // Only the full name works: with "US" Mixbook answers 200 and takes a ZIP of its own.
      await client.call('cartShippingAddress', { query: { postal_code: zip, country: 'United States' } });
      const cart = await fullCart(client);
      const now = cart.shipping?.postal_code;
      if (now?.slice(0, 5) !== zip.slice(0, 5)) throw refuse(`Mixbook did not take the ZIP ${zip}`, now ? `The cart now has ${now}.` : 'The cart has no ZIP now.');
      return minifiedResult({ ...describeCart(cart), previous_zip: before ?? null });
    },
  );

  server.registerTool(
    'mixbook_apply_coupon',
    {
      description: 'Use a coupon code on the cart, in place of the one it has, and show the new total. This orders nothing.',
      inputSchema: z.object({ code: z.string().trim().min(1).max(50) }),
      annotations: EDIT,
      _meta: familyMeta('change', { aliases: ['mixbook promo code'] }),
    },
    async ({ code }) => {
      const before = (await fullCart(client)).coupon?.code;
      await client.call('cartCoupon', { query: { coupon_code: code } });
      const cart = await readCart(client);
      // Mixbook answers 200 to a code that does not exist and keeps the old one.
      if (cart?.coupon?.code.toLowerCase() !== code.toLowerCase()) {
        throw refuse(`Mixbook did not accept the coupon ${code}`, cart?.coupon ? `The cart still has ${cart.coupon.code}.` : 'The cart has no coupon.');
      }
      return minifiedResult({ ...describeCart(cart), previous_coupon: before ?? null });
    },
  );
}
