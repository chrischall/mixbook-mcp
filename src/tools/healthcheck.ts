import type { McpServer } from '@modelcontextprotocol/server';
import { McpToolError } from '@chrischall/mcp-utils';
import { registerCredentialHealthcheckTool } from '@chrischall/mcp-utils/healthcheck';
import type { MixbookClient } from '../client.js';

/** `mixbook_healthcheck`: signs in exactly as the other tools do, then lists one photo. */
export function registerHealthcheckTools(server: McpServer, client: MixbookClient): void {
  registerCredentialHealthcheckTool({
    server,
    prefix: 'mixbook',
    hostLabel: 'www.mixbook.com',
    probePath: 'graphql',
    resolveCredential: async () => {
      const { source, login } = await client.whoAmI();
      return { source, detail: { login } };
    },
    probeFn: () => client.query('photos', { offset: 0, limit: 1 }),
    // The client's own errors say what to do, such as approving the browser extension, so their hints are the ones to show.
    classifyThrown: (err) => (err instanceof McpToolError && err.kind ? { kind: err.kind, hint: err.hint ?? err.message } : undefined),
  });
}
