import { describe, expect, it } from 'vitest';
import { GRAPHQL, REST } from '../src/api.js';

// This list is the whole reach of the server. Adding to it needs the same check: does it order, pay or close anything?
describe('what this server can send', () => {
  it('is exactly this', () => {
    expect(Object.values(REST).map((e) => `${e.method} ${e.path}`).sort()).toEqual([
      'GET /backgrounds',
      'GET /backgrounds/recommended',
      'GET /events',
      'GET /events/holidays/:year/:month',
      'GET /layouts',
      'GET /layouts/cover_layouts_by_origin_tag_group',
      'GET /stickers',
      'GET /stickers/recommended',
      'GET /v2/my/addresses/list',
      'GET /v2/my/addresses/recipients',
      'GET /v2/my/cart/set_coupon',
      'GET /v2/my/cart/set_shipping_address',
      'GET /v2/my/cart/set_shipping_method',
      'GET /v2/my/cart/show',
      'GET /v2/my/project/update',
      'GET /v2/my/projects/:id/content',
      'GET /v2/my/sessions/current',
      'GET /v2/products',
      'POST /events',
      'POST /projects/:id/autofill',
      'POST /v2/creation/generate_change_theme_preview',
      'POST /v2/my/addresses/create',
      'POST /v2/my/cart/sync_item',
      'POST /v2/my/photos/batch_destroy',
      'POST /v2/my/projects/:id/add_photos',
      'PUT /events/:id',
      'PUT /projects/:id',
    ]);
    const mutations = Object.values(GRAPHQL).flatMap((q) => /^mutation \w+\([^)]*\) \{ (\w+)/.exec(q)?.[1] ?? []);
    expect(mutations.sort()).toEqual(['archiveProject', 'createProject', 'restoreProject']);
  });

  it('never includes payment, checkout, placing an order, or deleting a project or the account', () => {
    const all = [...Object.values(REST).map((e) => e.path), ...Object.values(GRAPHQL).filter((q) => q.startsWith('mutation'))].join('\n').replaceAll('isOrdered', ''); // a field that is read
    expect(all).not.toMatch(/pay|checkout|credit_?card|order|gift|subscri|purchase|project\/delete|account/i);
  });
});
