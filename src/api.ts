// Every Mixbook request this server can make. Nothing else can be sent, and tests/api.test.ts fails if a payment,
// checkout, order-placing or account-closing one is added.
//
// Mixbook has two APIs behind the same sign-in. The app's GraphQL has the catalog, the project list and archiving.
// The website's REST API has what GraphQL lacks: the pages of a book, saving them, deleting photos, and the cart.
// REST uses GET for some changes, so `write` says which requests are changes.

interface Endpoint {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  /** Changes something in the account. */
  write?: true;
  timeoutMs?: number;
}

export const REST = {
  session: { method: 'GET', path: '/v2/my/sessions/current' },
  deletePhotos: { method: 'POST', path: '/v2/my/photos/batch_destroy', write: true },
  projectContent: { method: 'GET', path: '/v2/my/projects/:id/content' },
  addPhotos: { method: 'POST', path: '/v2/my/projects/:id/add_photos', write: true },
  renameProject: { method: 'GET', path: '/v2/my/project/update', write: true },
  // Only works out a layout; saveProject is what stores it. GraphQL's autofillProject stores one by itself, but it
  // dropped a 20-page book to 3 pages, below what the product can be printed with.
  autofill: { method: 'POST', path: '/projects/:id/autofill', timeoutMs: 120_000 },
  saveProject: { method: 'PUT', path: '/projects/:id', write: true, timeoutMs: 60_000 },
  // Works out a book in another theme and stores nothing, like autofill.
  changeTheme: { method: 'POST', path: '/v2/creation/generate_change_theme_preview', timeoutMs: 120_000 },
  // About 7 MB for a book. The covers of other designs are a list of their own.
  layouts: { method: 'GET', path: '/layouts', timeoutMs: 60_000 },
  coverLayouts: { method: 'GET', path: '/layouts/cover_layouts_by_origin_tag_group' },
  stickers: { method: 'GET', path: '/stickers' },
  stickersOfTheme: { method: 'GET', path: '/stickers/recommended' },
  backgrounds: { method: 'GET', path: '/backgrounds' },
  backgroundsOfTheme: { method: 'GET', path: '/backgrounds/recommended' },
  // Only here are envelopes listed; GraphQL's product list leaves them out.
  storeProducts: { method: 'GET', path: '/v2/products' },
  events: { method: 'GET', path: '/events' },
  createEvent: { method: 'POST', path: '/events', write: true },
  updateEvent: { method: 'PUT', path: '/events/:id', write: true },
  holidays: { method: 'GET', path: '/events/holidays/:year/:month' },
  addresses: { method: 'GET', path: '/v2/my/addresses/list' },
  recipients: { method: 'GET', path: '/v2/my/addresses/recipients' },
  createAddress: { method: 'POST', path: '/v2/my/addresses/create', write: true },
  cart: { method: 'GET', path: '/v2/my/cart/show' },
  syncCartItem: { method: 'POST', path: '/v2/my/cart/sync_item', write: true },
  cartShippingMethod: { method: 'GET', path: '/v2/my/cart/set_shipping_method', write: true },
  cartShippingAddress: { method: 'GET', path: '/v2/my/cart/set_shipping_address', write: true },
  cartCoupon: { method: 'GET', path: '/v2/my/cart/set_coupon', write: true },
} as const satisfies Record<string, Endpoint>;

export type RestName = keyof typeof REST;
export const endpoint = (name: RestName): Endpoint => REST[name];

const PROJECT = 'id name coverUrl baseType createdAt modifiedAt isArchived isOrdered projectPhotosCount intendedProduct { id }';
const SOLD = 'id isAvailable isOutOfStock basePriceCents productGroupId size { width height }';

export const GRAPHQL = {
  products: `query ProductsQuery { products { books { ${SOLD} basePricePageCount extraPagePriceCents minPageCount maxPageCount cover { name } paperType { marketingName } } calendars { ${SOLD} descriptiveName } cards { ${SOLD} pricing { tiers { quantity unitPriceCents } } trimType { name } paperType { marketingName } foilType { name } foldOrientation isMagnet } canvasPrints { ${SOLD} descriptiveName } metalPrints { ${SOLD} descriptiveName } acrylicPrints { ${SOLD} descriptiveName } posterPrints { ${SOLD} descriptiveName } labels { ${SOLD} descriptiveName } } }`,
  themes: `query Themes { themes { id name templates { id pageCount frontCoverUrl bestSellersRank tagGroupIds productGroupId photoCount } } tagGroups { books { id name } calendars { id name } cards { id name } } }`,
  projects: `query ProjectsListQuery($filter: ProjectFilter!, $order: ProjectOrder!) { myProjects(filter: $filter, order: $order) { ${PROJECT} } }`,
  project: `query ProjectQuery($id: ID!) { project(id: $id) { ${PROJECT} } }`,
  photos: `query MyPhotosQuery($offset: Int!, $limit: Int!) { myPhotos(input: { offset: $offset, limit: $limit }) { id name createdAt takenAt urls { small } } }`,
  orders: `query OrdersQuery { me { orders { id createdAt deliveredAt deliveryExpectedAt totalPriceCents currency { abbreviation } isCancelled shoppingCart { items { project { baseType } fullPriceCents } } } } }`,
  createProject: `mutation CreateProject($productId: Int!, $templateId: Int!, $origin: String!, $photoIds: [String!], $tagGroupId: Int!, $quantity: Int, $title: String, $startingMonthYear: String) { createProject(input: { productId: $productId templateId: $templateId origin: $origin photoIds: $photoIds tagGroupId: $tagGroupId quantity: $quantity title: $title startingMonthYear: $startingMonthYear }) { project { ${PROJECT} } errors } }`,
  archiveProject: `mutation ArchiveProject($projectId: Int!) { archiveProject(input: { id: $projectId }) { success errors } }`,
  restoreProject: `mutation RestoreProject($projectId: Int!) { restoreProject(input: { id: $projectId }) { success errors } }`,
} as const;

export type GraphqlName = keyof typeof GRAPHQL;

export const REST_URL = 'https://www.mixbook.com/api';
export const GRAPHQL_URL = 'https://www.mixbook.com/graphql';
export const UPLOAD_URL = 'https://upload.mixbook.com/upload/photo?version=2';
/** Covers and photos. Read without a credential. */
export const MEDIA_HOST = 'media.mixbook.com';
