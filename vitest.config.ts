import { defineFleetConfig } from '@chrischall/mcp-utils/test/vitest';

// `npm run test:coverage` (CI) enforces 100% over src/** minus the stdio entry src/index.ts.
export default defineFleetConfig({
  setupFiles: ['./tests/_setup.ts'],
  exclude: ['**/worktrees/**'],
  coverage100: true,
});
