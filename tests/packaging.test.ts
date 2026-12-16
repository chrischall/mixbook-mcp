import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { runMcp } from '@chrischall/mcp-utils';
import {
  annotationProblems, checkManifestRoster, checkPackaging, checkReleaseFiles, expectMintHintContract, listRegisteredTools, mintHintReport, versionSyncTest,
} from '@chrischall/mcp-utils/test';
import type { MixbookClient } from '../src/client.js';

// The tools src/index.ts itself hands to runMcp, so a new one cannot be left out here.
vi.mock('@chrischall/mcp-utils', async (original) => ({ ...(await original<object>()), runMcp: vi.fn() }));
await import('../src/index.js');
const { tools: registrars } = vi.mocked(runMcp<MixbookClient>).mock.calls[0]![0];
const tools = await listRegisteredTools(registrars.map((register) => (s) => register(s, {} as MixbookClient)));

const root = join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

it('the package files are consistent', () => {
  expect(checkPackaging({ root, requireFiles: ['.mcp.json', 'server.json', '.claude-plugin'] })).toEqual([]);
  expect(checkReleaseFiles({ root, versionFiles: ['src/version.ts'], initialVersion: '0.1.0' })).toEqual([]);
  expect(versionSyncTest({ srcDir: join(root, 'src'), pkgPath: join(root, 'package.json') })).toEqual([]);
});

it('the manifest and the README name exactly the registered tools', () => {
  expect(checkManifestRoster({ root, registered: tools.map((t) => t.name), readme: true, prefix: 'mixbook_' })).toEqual([]);
});

it('every place that lists the settings lists the same ones', () => {
  const names = Object.keys(JSON.parse(read('manifest.json')).server.mcp_config.env).sort();
  expect(Object.keys(JSON.parse(read('.mcp.json')).mcpServers.mixbook.env).sort()).toEqual(names);
  expect(JSON.parse(read('server.json')).packages[0].environmentVariables.map((e: { name: string }) => e.name).sort()).toEqual(names);
  for (const name of names) {
    expect(read('README.md')).toContain(`\`${name}\``);
    expect(read('.env.example')).toContain(`# ${name}=`);
  }
  for (const { name } of parse(read('mint.yaml')).env) expect(names).toContain(name);
});

it('asks the host for the browser bridge in the block the host reads', () => {
  const { transport } = parse(read('mint.yaml'));
  expect(transport).toMatchObject({ bridge: true, mode: 'optional', origins: ['mixbook.com', 'www.mixbook.com'] });
  for (const phrase of [transport.reason, transport.unlocks, transport.without]) expect(phrase).toEqual(expect.any(String));
});

it('every tool has complete, consistent annotations', () => {
  expect(annotationProblems(tools)).toEqual([]);
});

it('every tool but the healthcheck carries a family hint', () => {
  expectMintHintContract(tools, { prefix: 'mixbook', domain: 'family' });
  const { byIntent } = mintHintReport(tools, { prefix: 'mixbook', domain: 'family' });
  expect([...byIntent.lookup!].sort()).toEqual(
    ['find_duplicates', 'get_cart', 'get_project', 'list_addresses', 'list_events', 'list_orders', 'list_photos', 'list_products', 'list_projects', 'search_art', 'search_layouts', 'search_themes', 'show_pages'].map((t) => `mixbook_${t}`),
  );
});

// Anything that destroys, spends or exposes something must ask first.
it('exactly these tools ask for a confirmation', () => {
  const gated = tools.filter((t) => 'confirmToken' in ((t.inputSchema as { properties?: object }).properties ?? {})).map((t) => t.name);
  expect(gated.sort()).toEqual(['add_to_cart', 'arrange_pages', 'autofill', 'change_theme', 'delete_photos', 'place_photos', 'remove_from_cart', 'undo', 'upload_photos'].map((t) => `mixbook_${t}`));
});
