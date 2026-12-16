import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { McpToolError } from '@chrischall/mcp-utils';
import { createTestHarness, parseToolResult } from '@chrischall/mcp-utils/test';
import { registerHealthcheckTools } from '../src/tools/healthcheck.js';
import { MixbookClient } from '../src/client.js';
import { FakeMixbook, PAIR, SECRETS, json } from './_mixbook.js';

const bootstrap = vi.hoisted(() => vi.fn());
vi.mock('@fetchproxy/bootstrap', () => ({ bootstrap }));

const file = () => join(process.env.HOME!, '.mixbook-mcp', 'session.json');
const denied = () => json({ error: 'Not authorized.' }, 403);
let fake: FakeMixbook;

beforeEach(() => {
  fake = new FakeMixbook().install();
  bootstrap.mockReset().mockImplementation(async (options) => {
    options.onPairCode('1234-5678');
    return { capturedHeaders: { cookie: `other=private; ${PAIR}; _mixbook_com_session=abc` } };
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('signing in', () => {
  it('uses MIXBOOK_SESSION and stores nothing', async () => {
    process.env.MIXBOOK_SESSION = PAIR;
    expect(await new MixbookClient().whoAmI()).toEqual({ source: 'env', login: 'me@example.com' });
    expect(fake.calls[0]!.cookie).toBe(PAIR);
    expect(bootstrap).not.toHaveBeenCalled();
    expect(existsSync(file())).toBe(false);
  });

  it('refuses a MIXBOOK_SESSION that lacks one of the cookies', async () => {
    process.env.MIXBOOK_SESSION = 'remember_me=x';
    await expect(new MixbookClient().whoAmI()).rejects.toThrow(/needs both cookies/);
    expect(fake.calls).toEqual([]);
  });

  it('reads the browser once, keeps only the two cookies, and reuses them', async () => {
    expect((await new MixbookClient().whoAmI()).source).toBe('browser');
    const asked = bootstrap.mock.calls[0]![0];
    expect(asked.domains).toEqual(['mixbook.com']);
    expect(asked.declare).toEqual({ cookies: [], localStorage: [], sessionStorage: [], captureHeaders: [{ host: 'www.mixbook.com', path: '/api/*', headerName: 'cookie' }] });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('1234-5678'));
    const saved = readFileSync(file(), 'utf8');
    expect(saved).toContain('fake-remember');
    expect(saved).not.toMatch(/private|_mixbook_com_session/);
    expect((await new MixbookClient().whoAmI()).source).toBe('cache');
    expect(bootstrap).toHaveBeenCalledTimes(1);
  });

  it('asks the browser again when the saved sign-in is refused', async () => {
    await new MixbookClient().whoAmI();
    let refusals = 1;
    fake.on('sessions/current', () => (refusals-- > 0 ? denied() : undefined));
    expect((await new MixbookClient().whoAmI()).source).toBe('browser');
    expect(bootstrap).toHaveBeenCalledTimes(2);
  });

  it('keeps the saved sign-in when Mixbook is only down, or when there is no browser to ask', async () => {
    await new MixbookClient().whoAmI();
    fake.on('sessions/current', () => json({ error: 'down' }, 500));
    await expect(new MixbookClient().whoAmI()).rejects.toThrow(/HTTP 500/);
    fake.override = () => denied();
    process.env.MIXBOOK_DISABLE_BRIDGE = '1';
    await expect(new MixbookClient().whoAmI()).rejects.toMatchObject({ kind: 'credential_rejected', hint: expect.stringContaining('then try again') });
    expect(existsSync(file())).toBe(true);
    expect(bootstrap).toHaveBeenCalledTimes(1);
  });

  it('reports a refused MIXBOOK_SESSION instead of replacing it', async () => {
    process.env.MIXBOOK_SESSION = PAIR;
    fake.override = () => json({}, 401);
    await expect(new MixbookClient().whoAmI()).rejects.toMatchObject({ kind: 'credential_rejected', hint: expect.stringContaining('MIXBOOK_SESSION') });
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it('says what to do when there is no sign-in to be found', async () => {
    bootstrap.mockRejectedValueOnce(new Error('no extension'));
    await expect(new MixbookClient().whoAmI()).rejects.toThrow(/could not read the Mixbook sign-in from the browser \(no extension\)/);
    bootstrap.mockResolvedValueOnce({ capturedHeaders: {} });
    await expect(new MixbookClient().whoAmI()).rejects.toMatchObject({ kind: 'no_credential', hint: expect.stringContaining('Remember me') });
    process.env.MIXBOOK_DISABLE_BRIDGE = 'true';
    await expect(new MixbookClient().whoAmI()).rejects.toThrow(/no Mixbook sign-in is configured/);
  });

  it('says to approve the browser extension first when that is what is missing', async () => {
    bootstrap.mockRejectedValueOnce(new Error('fetchproxy: pairing not yet approved for "mixbook-mcp". Approve pair code 1234-5678, then retry.'));
    await expect(new MixbookClient().whoAmI()).rejects.toMatchObject({ message: expect.stringContaining('1234-5678'), hint: expect.stringMatching(/approve first/) });
  });

  it('says so in the healthcheck too', async () => {
    bootstrap.mockRejectedValue(new Error('fetchproxy: pairing not yet approved for "mixbook-mcp". Approve pair code 1234-5678, then retry.'));
    const h = await createTestHarness((s) => registerHealthcheckTools(s, new MixbookClient()));
    const said = parseToolResult<any>(await h.callTool('mixbook_healthcheck', {}));
    await h.close();
    expect(said).toMatchObject({ ok: false, error: { kind: 'no_credential', message: expect.stringContaining('1234-5678') }, hint: expect.stringMatching(/approve first/) });
  });

  it('still signs in when the sign-in cannot be saved, or saving is off', async () => {
    process.env.MIXBOOK_SESSION_FILE = '/dev/null/session.json';
    expect((await new MixbookClient().whoAmI()).source).toBe('browser');
    delete process.env.MIXBOOK_SESSION_FILE;
    process.env.MIXBOOK_SESSION_CACHE = 'false';
    expect((await new MixbookClient().whoAmI()).source).toBe('browser');
    expect(existsSync(file())).toBe(false);
  });

  it('signs in once for calls made together, and again after a failure', async () => {
    process.env.MIXBOOK_SESSION = PAIR;
    let fail = true;
    fake.on('sessions/current', () => (fail ? json({}, 500) : undefined));
    const client = new MixbookClient();
    await expect(client.whoAmI()).rejects.toThrow();
    fail = false;
    await Promise.all([client.whoAmI(), client.whoAmI(), client.call('cart')]);
    expect(fake.to('sessions/current')).toHaveLength(2);
  });

  it('refuses a session without the fields an upload needs', async () => {
    process.env.MIXBOOK_SESSION = PAIR;
    fake.on('sessions/current', () => json({ data: {} }));
    const err = await new MixbookClient().whoAmI().catch((e) => e as McpToolError);
    expect(String(err)).toMatch(/without its usual fields/);
    for (const secret of SECRETS) expect(String(err)).not.toContain(secret);
  });
});
