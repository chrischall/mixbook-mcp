// Printed envelopes for cards. Mixbook makes them a part of the card's cart item.
import type { MixbookClient } from './client.js';

export const ENVELOPE_FONTS = ['Helvetica Neue LT Com', 'Century Gothic', 'Lilly', 'Mrs Eaves', 'Mrs Eaves Petit Caps', 'Beton Com', 'New Caledonia', 'American Typewriter', 'Sofia'] as const;
export const ENVELOPE_COLORS = ['#333333', '#5B5B5B', '#971986', '#5B07B9', '#0F57BB', '#0D8A98', '#4B9C38', '#EB4116'] as const;
const ENVELOPE = 150;

/** The website tells the two kinds apart by these numbers too: 5000 and up are blank, 5100 and up printed. */
export const isPrinted = (productId: number): boolean => productId >= 5100 && productId < 5200;

interface StoreProduct {
  id: number;
  base_type_id: number;
  is_available: boolean;
  is_out_of_stock: boolean;
  is_printed?: boolean;
  base_price_cents: number;
  size: { width: number; height: number };
}

/** The envelope on sale for a card of this size. Only the website's product list has envelopes. */
export async function envelopeFor(client: MixbookClient, { width, height }: { width: number; height: number }, printed: boolean): Promise<StoreProduct | undefined> {
  const products = await client.storeProducts<StoreProduct>();
  return products.find((p) => p.base_type_id === ENVELOPE && p.is_printed === printed && p.is_available && !p.is_out_of_stock && p.size.width * p.size.height === width * height);
}

export interface Address {
  id: number;
  full_name: string;
  street_line_1: string;
  street_line_2?: string | null;
  city: string;
  region: string;
  region_abbr?: string;
  postal_code: string;
  country: string;
}

/** The people cards go to, and the user's own addresses. An envelope takes either for either. */
export async function addressesOf(client: MixbookClient): Promise<{ recipients: Address[]; own: Address[] }> {
  const [recipients, own] = await Promise.all([client.call<Address[]>('recipients'), client.call<Address[]>('addresses')]);
  return { recipients, own };
}
