import type { McpServer } from '@modelcontextprotocol/server';
import { messageOf, minifiedResult } from '@chrischall/mcp-utils';
import { z } from 'zod';
import type { MixbookClient } from '../client.js';
import { addressesOf, type Address } from '../envelopes.js';
import { ADD, READ, familyMeta, refuse } from './_shared.js';

const describe = (a: Address) => ({
  address_id: a.id,
  full_name: a.full_name,
  address: [a.street_line_1, a.street_line_2, a.city, `${a.region_abbr ?? a.region} ${a.postal_code}`, a.country].filter(Boolean).join(', '),
});

const line = z.string().trim().min(1).max(100);

export function registerAddressTools(server: McpServer, client: MixbookClient): void {
  server.registerTool(
    'mixbook_list_addresses',
    {
      description: 'List the addresses saved on the Mixbook account that can be printed on card envelopes: the recipients, and the user\'s own for the return address. Read-only.',
      inputSchema: z.object({}),
      annotations: READ,
      _meta: familyMeta('lookup', { aliases: ['mixbook address book', 'card recipients'] }),
    },
    async () => {
      const { recipients, own } = await addressesOf(client);
      return minifiedResult({ recipients: recipients.map(describe), own_addresses: own.map(describe) });
    },
  );

  server.registerTool(
    'mixbook_add_address',
    {
      description:
        'Save an address on the Mixbook account, to print on card envelopes with mixbook_add_to_cart. Use only an address the user gave for this. ' +
        'Nothing is mailed to it. It can be changed or deleted only on mixbook.com.',
      inputSchema: z.object({
        for: z.enum(['recipient', 'return']).default('recipient').describe('"return" saves it with the user\'s own addresses.'),
        full_name: line.describe('First and last name.'),
        street: line,
        street_2: line.optional(),
        city: line,
        region: line.describe('State or province, such as "IL".'),
        postal_code: line,
        country: line.default('US').describe('Two-letter code.'),
        check_address: z.boolean().default(true).describe('Return addresses only: have Mixbook check that the address exists. Turn it off only when the user says that the address is right.'),
      }),
      annotations: ADD,
      _meta: familyMeta('change', { aliases: ['add card recipient'] }),
    },
    async ({ for: list, street, street_2, check_address, ...rest }) => {
      const address = { ...rest, street_line_1: street, ...(street_2 ? { street_line_2: street_2 } : {}) };
      try {
        const saved = await client.call<{ address: Address }>('createAddress', { body: { address, ...(list === 'recipient' ? { recipient: true } : { validate: check_address }) } });
        return minifiedResult({ ...describe(saved.address), ...(list === 'recipient' ? { note: "Saved as typed: Mixbook does not check a recipient's address. Read it back to the user." } : {}) });
      } catch (err) {
        if (!/AddressInvalid/.test(messageOf(err))) throw err;
        throw refuse('Mixbook could not verify this address (AddressInvalidOrPartiallyVerified)', 'Check it with the user. If it is right, call again with check_address: false.');
      }
    },
  );
}
