import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';

// The npm bin and the bundle both start and list their tools with nothing configured, as a host's install check needs.
// Skipped without dist/. CI builds first.
defineServerBootSuite({
  root: join(import.meta.dirname, '..'),
  minTools: 23,
  mustInclude: ['mixbook_healthcheck', 'mixbook_create_project', 'mixbook_get_cart'],
  blankEnv: ['MIXBOOK_SESSION'],
  build: 'skip-if-missing',
});
