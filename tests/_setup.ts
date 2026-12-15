// Keeps every test off the real machine: a throwaway HOME, no MIXBOOK_* or MCP_* settings, and no network.
import { afterAll, afterEach, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'mixbook-test-home-'));
process.env.HOME = home;
process.env.USERPROFILE = home;

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(MIXBOOK|MCP)_/.test(name)) delete process.env[name];
  rmSync(join(home, '.mixbook-mcp'), { recursive: true, force: true });
  vi.stubGlobal('fetch', async (url: string) => {
    throw new Error(`a test tried to reach ${url}`);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
