#!/usr/bin/env node
import { loadDotenvSafely, runMcp } from '@chrischall/mcp-utils';
import { fileURLToPath } from 'node:url';
import { client } from './client.js';
import { registerAddressTools } from './tools/addresses.js';
import { registerCalendarTools } from './tools/calendar.js';
import { registerCartTools } from './tools/cart.js';
import { registerCatalogTools } from './tools/catalog.js';
import { registerDesignTools } from './tools/design.js';
import { registerHealthcheckTools } from './tools/healthcheck.js';
import { registerOrderTools } from './tools/orders.js';
import { registerPageTools } from './tools/pages.js';
import { registerPhotoTools } from './tools/photos.js';
import { registerProjectTools } from './tools/projects.js';
import { VERSION } from './version.js';

// For local dev. Nothing imported above reads the environment until it is used.
await loadDotenvSafely({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

// The sign-in is looked up on the first tool call, so the server starts and lists its tools without one.
await runMcp({
  name: 'mixbook',
  version: VERSION,
  deps: client,
  tools: [registerHealthcheckTools, registerCatalogTools, registerPhotoTools, registerProjectTools, registerPageTools, registerDesignTools, registerCalendarTools, registerAddressTools, registerCartTools, registerOrderTools],
  banner:
    '[mixbook-mcp] Unofficial Mixbook connector, developed and maintained by AI (Claude Code). ' +
    'Own account only; it fills the cart and never checks out. Use at your own discretion.',
});
