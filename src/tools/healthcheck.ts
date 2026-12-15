import type { McpServer } from '@modelcontextprotocol/server';
import { McpToolError } from '@chrischall/mcp-utils';
import { registerCredentialHealthcheckTool } from '@chrischall/mcp-utils/healthcheck';
import type { MixbookClient } from '../client.js';
import { NoCredentialError } from '../session.js';

/** `mixbook_healthcheck`: signs in exactly as the other tools do, then lists one photo. */
export function registerHealthcheckTools(server: McpServer, client: MixbookClient): void {
  registerCredentialHealthcheckTool({
    server,
    prefix: 'mixbook',
    hostLabel: 'www.mixbook.com',
    probePath: 'graphql',
    resolveCredential: async () => {
      try {
        const { source, login } = await client.whoAmI();
        return { source, detail: { login } };
      } catch (err) {
        if (err instanceof NoCredentialError) return { source: null };
        throw err;
      }
    },
    probeFn: () => client.query('photos', { offset: 0, limit: 1 }),
    classifyThrown: (err) => (err instanceof McpToolError && err.kind ? { kind: err.kind, hint: err.hint ?? err.message } : undefined),
    hints: {
      no_credential:
        'No Mixbook sign-in found. Sign in at mixbook.com with "Remember me" ticked, in a browser that has the ContextMint Bridge ' +
        'extension, and reload that page while this runs. Or set MIXBOOK_SESSION to "remember_me=...; session_version=...".',
      credential_rejected: 'Mixbook did not accept the saved sign-in. Sign in at mixbook.com with "Remember me" ticked, then try again.',
    },
  });
}
