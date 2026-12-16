import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MixbookClient, client as shared } from '../src/client.js';
import { FakeMixbook, PAIR, SECRETS, json } from './_mixbook.js';

let fake: FakeMixbook;
let client: MixbookClient;
beforeEach(() => {
  process.env.MIXBOOK_SESSION = PAIR;
  fake = new FakeMixbook().install();
  client = new MixbookClient();
});

const unauthorized = () => json({ data: null, errors: [{ message: 'no', extensions: { code: 'UNAUTHORIZED' } }] });

describe('requests', () => {
  it('sends the session, the CSRF token and the cookies Mixbook sets', async () => {
    fake.on('sessions/current', () => new Response(JSON.stringify({ data: { session: { id: 1, authenticity_token: 'fake-csrf', oauth_token: 'fake-oauth' } } }), { headers: { 'set-cookie': '_mixbook_com_session=live; path=/' } }));
    await client.call('cart');
    expect(fake.calls[1]).toMatchObject({ method: 'GET', path: '/api/v2/my/cart/show', cookie: `${PAIR}; _mixbook_com_session=live`, headers: { 'x-csrf-token': 'fake-csrf' } });
    expect(shared).toBeInstanceOf(MixbookClient);
  });

  it('signs in again once when the session has ended', async () => {
    let ended = 1;
    fake.on('cart/show', () => (ended-- > 0 ? json({ error: 'Not authorized.' }, 403) : undefined));
    expect(await client.call('cart')).toEqual({ cart: null });
    let expired = 1;
    fake.on('MyPhotos', () => (expired-- > 0 ? unauthorized() : undefined));
    await client.query('photos', { offset: 0, limit: 1 });
    expect(fake.to('sessions/current')).toHaveLength(3);
  });

  it('gives up after the second refusal, with a hint', async () => {
    fake.on('cart/show', () => json({ error: 'Not authorized.' }, 403));
    await expect(client.call('cart')).rejects.toMatchObject({ status: 403, hint: expect.stringContaining('not on this account') });
    expect(fake.to('cart/show')).toHaveLength(2);
    fake.on('MyPhotos', unauthorized);
    await expect(client.query('photos')).rejects.toThrow(/photos failed: no/);
  });

  it.each([
    ['a message in an object', () => json({ error: { message: 'Project version conflict' } }, 409), /HTTP 409\): Project version conflict/],
    ['no message', () => json({}, 500), /cart failed \(HTTP 500\)$/],
    ['an HTML error page', () => new Response('<html>', { status: 502 }), /cart failed \(HTTP 502\)$/],
    ['a 200 that is not JSON', () => new Response('<html>'), /the reply was not JSON/],
    ['success: false', () => json({ data: { success: false } }), /refused this request/],
  ])('reports %s', async (_, answer, message) => {
    fake.on('cart/show', answer);
    await expect(client.call('cart')).rejects.toThrow(message);
  });

  it('reports a GraphQL error, an empty answer and a failed request', async () => {
    fake.on('MyPhotos', () => json({ errors: [{ message: 'bad field' }] }));
    await expect(client.query('photos')).rejects.toThrow(/photos failed: bad field/);
    fake.on('MyPhotos', () => json({}));
    await expect(client.query('photos')).rejects.toThrow(/photos failed: no data/);
    fake.on('MyPhotos', () => json({}, 500));
    await expect(client.query('photos')).rejects.toThrow(/photos failed \(HTTP 500\)/);
  });

  it('never repeats a credential that Mixbook sends back', async () => {
    fake.on('cart/show', () => json({ error: `bad ${SECRETS.join(' ')}` }, 400));
    const err = await client.call('cart').catch(String);
    for (const secret of SECRETS) expect(err).not.toContain(secret);
  });

  it('says a change may have been made when it timed out, but not for a read', async () => {
    process.env.MIXBOOK_REQUEST_TIMEOUT_MS = '20';
    const hang = () => new Promise<Response>(() => {});
    await client.whoAmI();
    fake.override = hang;
    await expect(client.call('syncCartItem', { body: {} })).rejects.toThrow(/not known whether the change was made/);
    await expect(client.call('cart')).rejects.not.toThrow(/not known/);
    await expect(client.mutate('archiveProject', { projectId: 1 }, 'x', 'y')).rejects.toThrow(/not known/);
  });

  it('explains a network failure', async () => {
    await client.whoAmI();
    fake.override = () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }));
    await expect(client.call('cart')).rejects.toThrow(/Mixbook/);
  });

  it('keeps a large list for six hours, but not a failure', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    fake.on('ProductsQuery', () => json({}, 500));
    await expect(client.cached('products')).rejects.toThrow();
    fake.override = undefined;
    await client.cached('products');
    await client.cached('products');
    expect(fake.to('ProductsQuery')).toHaveLength(2);
    vi.setSystemTime(Date.now() + 7 * 60 * 60 * 1000);
    await client.cached('products');
    expect(fake.to('ProductsQuery')).toHaveLength(3);
  });

  it('refuses an empty project, an empty layout, and a failed upload', async () => {
    fake.on('/content', () => json({ data: null }));
    await expect(client.project('11')).rejects.toThrow(/no project 11/);
    fake.on('/autofill', () => json({ data: { variations: [] } }));
    await expect(client.layOut(11)).rejects.toThrow(/no layout/);
    fake.on('/upload/photo', () => json({ error: 'too small' }));
    await expect(client.uploadPhoto(new Uint8Array([1]), 'a.jpg', 'image/jpeg')).rejects.toThrow(/upload failed.*too small/);
    fake.on('/upload/photo', () => new Response('', { status: 500 }));
    await expect(client.uploadPhoto(new Uint8Array([1]), 'a.jpg', 'image/jpeg')).rejects.toThrow(/upload failed \(HTTP 500\)/);
  });

  it('loads pictures only from Mixbook, and without a credential', async () => {
    expect([...(await client.image('https://media.mixbook.com/a.jpg'))]).toEqual([0xff, 0xd8]);
    expect(fake.calls[0]!.cookie).toBe('');
    await expect(client.image('https://example.com/a.jpg')).rejects.toThrow();
    fake.override = () => new Response('', { status: 404 });
    await expect(client.image('https://media.mixbook.com/a.jpg')).rejects.toThrow(/HTTP 404/);
  });
});

describe('pictures', () => {
  const URL = 'https://media.mixbook.com/a.png';
  const tries = () => fake.calls.filter((c) => c.path === '/a.png').length;
  it('are asked for again after a failed connection or a server error', async () => {
    const failures = [() => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) })), () => new Response('', { status: 503 })];
    fake.on('/a.png', () => failures.shift()?.());
    expect(await client.image(URL)).toHaveLength(2);
    expect(tries()).toBe(3);
  });
  it('are not asked for again when they are too large', async () => {
    fake.on('/a.png', () => new Response('x', { headers: { 'content-length': '999999999' } }));
    await expect(client.image(URL)).rejects.toThrow(/too large|limit|bytes/i);
    expect(tries()).toBe(1);
  });
  it('are given up after three tries, and at once when they do not exist', async () => {
    fake.on('/a.png', () => new Response('', { status: 503 }));
    await expect(client.image(URL)).rejects.toThrow(/HTTP 503/);
    expect(tries()).toBe(3);
    fake.calls = [];
    fake.on('/a.png', () => new Response('', { status: 404 }));
    await expect(client.image(URL)).rejects.toThrow(/HTTP 404/);
    expect(tries()).toBe(1);
  });
});
