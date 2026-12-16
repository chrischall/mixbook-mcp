import { beforeEach, describe, expect, it } from 'vitest';
import { callConfirmed, confirmPreview, parseToolResult, textOf, type TestHarness } from '@chrischall/mcp-utils/test';
import { makeProject, page, startTools, type FakeMixbook } from './_mixbook.js';

let h: TestHarness;
let fake: FakeMixbook;
beforeEach(async () => {
  ({ h, fake } = await startTools());
  fake.projects.set(11, makeProject({ intended_product: { id: 300, width: 7, height: 5, effective_aspect_ratio: 1.4 }, pages: [page(-1, [])] }));
  return () => h.close();
});
const run = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const result = await h.callTool(name, args);
  return result.isError ? { error: textOf(result) } : parseToolResult(result);
};
const add = async (envelopes: object | undefined, quantity = 5): Promise<any> => {
  const result = await callConfirmed(h, 'mixbook_add_to_cart', { project_id: 11, quantity, ...(envelopes ? { envelopes } : {}) });
  return result.isError ? { error: textOf(result) } : parseToolResult(result);
};
const refused = async (envelopes: object, quantity = 5): Promise<string> => (await run('mixbook_add_to_cart', { project_id: 11, quantity, envelopes })).error;
const sent = () => fake.to('sync_item').at(-1)!.body;

describe('addresses', () => {
  const address = { full_name: 'Di Friend', street: '9 Example Street', city: 'Springfield', region: 'IL', postal_code: '62701' };
  it('lists the people cards go to and the user\'s own', async () => {
    const { recipients, own_addresses } = await run('mixbook_list_addresses');
    expect(recipients[1]).toEqual({ address_id: 42, full_name: 'Cy Friend', address: '1 Example Street, Apt 2, Springfield, IL 62701, United States' });
    expect(own_addresses).toEqual([{ address_id: 31, full_name: 'Ann Sender', address: '1 Example Street, Springfield, IL 62701, United States' }]);
  });
  it('saves one in the list it is for', async () => {
    expect(await run('mixbook_add_address', { ...address, street_2: 'Apt 1' })).toEqual({
      address_id: 50, full_name: 'Di Friend', address: '9 Example Street, Apt 1, Springfield, IL 62701, US', note: expect.stringMatching(/does not check/),
    });
    expect(fake.to('addresses/create')[0]!.body).toEqual({
      address: { full_name: 'Di Friend', street_line_1: '9 Example Street', street_line_2: 'Apt 1', city: 'Springfield', region: 'IL', postal_code: '62701', country: 'US' }, recipient: true,
    });
    expect(await run('mixbook_add_address', { ...address, for: 'return' })).not.toHaveProperty('note');
    expect(fake.to('addresses/create')[1]!.body).toMatchObject({ validate: true });
    expect(fake.to('addresses/create')[1]!.body).not.toHaveProperty('recipient');
    expect(fake.addresses).toHaveLength(2);
  });
  it('says what Mixbook has against a return address, and saves it unchecked when told to', async () => {
    const own = { ...address, for: 'return' };
    expect((await run('mixbook_add_address', { ...own, full_name: 'Di' })).error).toMatch(/full_name: must include last name/);
    const odd = { ...own, postal_code: '00001' };
    expect((await run('mixbook_add_address', odd)).error).toMatch(/AddressInvalidOrPartiallyVerified[\s\S]*check_address: false/);
    expect(await run('mixbook_add_address', { ...odd, check_address: false })).toMatchObject({ address_id: 50 });
  });
});

describe('printed envelopes', () => {
  it('prints an envelope for each recipient, after a confirmation with the names and the price', async () => {
    const envelopes = { recipient_ids: [41, '42'], return_address_id: 31 };
    const asked = JSON.stringify(await confirmPreview(h, 'mixbook_add_to_cart', { project_id: 11, quantity: 5, envelopes }));
    expect(asked).toMatch(/"printed_envelopes":2/);
    expect(asked).toMatch(/Bo Friend.*Cy Friend/);
    expect(asked).toMatch(/"return_address":"Ann Sender"/);
    expect(asked).toMatch(/"envelopes_usd":0\.5/);
    expect(asked).toMatch(/3 cards get a blank envelope/);
    expect(await add(envelopes)).toMatchObject({ items: [{ quantity: 5, printed_envelopes: 2, printed_envelopes_usd: 0.5 }] });
    expect(sent().envelope).toEqual({
      product_id: 5103, styles: { font: { family_name: 'Helvetica Neue LT Com', color: '#333333' }, format: 'Standard' },
      return_address_enabled: 'on', return_address_id: 31, recipient_address_enabled: 'on', recipient_address_ids: [41, 42],
    });
  });
  it('prints only the return address, on all of them', async () => {
    expect(await add({ return_address_id: 31, font: 'Sofia', color: '#0F57BB' })).toMatchObject({ items: [{ printed_envelopes: 5 }] });
    expect(sent().envelope).toEqual({ product_id: 5103, styles: { font: { family_name: 'Sofia', color: '#0F57BB' }, format: 'Standard' }, return_address_enabled: 'on', return_address_id: 31 });
  });
  // Seen live: a change of quantity without an envelope keeps the printed ones.
  it('keeps them when only the quantity changes, and goes back to blank ones', async () => {
    await add({ recipient_ids: [41] });
    expect(await add(undefined, 10)).toMatchObject({ items: [{ quantity: 10, printed_envelopes: 1 }] });
    expect(sent()).not.toHaveProperty('envelope');
    expect((await add({}, 10)).items[0]).not.toHaveProperty('printed_envelopes');
    expect(sent().envelope).toEqual({ product_id: 5003 });
  });
  // Seen live: the cart takes an address that does not exist, and an envelope of the wrong size.
  it('refuses what Mixbook would take without a word', async () => {
    expect(await refused({ recipient_ids: [41, 7], return_address_id: 8 })).toMatch(/no address 7, 8/);
    expect(await refused({ recipient_ids: [41, 41] })).toMatch(/same recipient twice/);
    fake.recipients = Array.from({ length: 6 }, (_, i) => ({ ...fake.recipients[0]!, id: 60 + i }));
    expect(await refused({ recipient_ids: [60, 61, 62, 63, 64, 65] })).toMatch(/6 recipients and only 5 cards/);
    fake.projects.set(11, makeProject());
    expect(await refused({ recipient_ids: [60] }, 1)).toMatch(/only cards come with envelopes/);
    expect(fake.to('sync_item')).toEqual([]);
  });
  it('says when there is no envelope of that size', async () => {
    fake.on('/v2/products', () => new Response(JSON.stringify({ data: { 'en-US': [] } })));
    expect(await refused({ recipient_ids: [41] })).toMatch(/no printed envelope for the 7 x 5/);
    expect(await refused({})).toMatch(/no blank envelope/);
  });
});
