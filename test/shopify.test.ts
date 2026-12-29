import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { buildClientSchema, parse, validate } from 'graphql';
import { loadConfig } from '../src/config.js';
import { CART_CREATE, CART_EXISTS, PRODUCTS } from '../src/shopify/queries.js';
import { outside, start } from './helpers.js';

const ENV = { SHOPIFY_STORE: 'https://yaffah-test.myshopify.com/', SHOPIFY_STOREFRONT_TOKEN: 'sf', SHOPIFY_CLIENT_ID: 'id', SHOPIFY_CLIENT_SECRET: 'secret' };
const variant = (size: string, free = true, currencyCode = 'INR') => ({ id: `gid://shopify/ProductVariant/${size}`, availableForSale: free, price: { amount: '42000.0', currencyCode }, selectedOptions: [{ name: 'Size', value: size }] });
const node = (handle: string, o: object = {}) => ({ id: 'gid://shopify/Product/1', handle, title: 'Silk Kaftan', description: 'Long.', productType: 'Kaftan', tags: [], images: { nodes: [{ url: 'https://cdn.shopify.com/a.jpg' }] }, metafields: [{ key: 'fabric', value: 'Silk' }, null, null], variants: { nodes: [variant('S', false), variant('M')] }, ...o });
const page = (...nodes: object[]) => ({ json: { data: { products: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } });

test('storefront queries match the Shopify schema', () => {
  const file = createRequire(import.meta.url).resolve('@shopify/hydrogen-react/storefront.schema.json');
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const schema = buildClientSchema(raw.data ?? raw);
  for (const q of [PRODUCTS, CART_CREATE, CART_EXISTS]) assert.deepEqual(validate(schema, parse(q)).map(e => e.message), []);
});

test('products are read page by page, and unusable ones are hidden', async () => {
  outside((_u, b) => b.variables.after ? page(node('two'), node('euro', { variants: { nodes: [variant('M', true, 'EUR')] } }), node('mug', { productType: 'Homeware' }))
    : { json: { data: { products: { pageInfo: { hasNextPage: true, endCursor: 'x' }, nodes: [node('one')] } } } });
  const app = await start(ENV);
  const r = await app.call('GET', '/catalogue');
  assert.equal(r.body.source, 'shopify');
  assert.deepEqual(r.body.products.map((p: any) => p.id), ['one', 'two']);
  const p = r.body.products[0];
  assert.deepEqual([p.category, p.price, p.sizes, p.soldOutSizes, p.fabric], ['kaftans', 42000, ['S', 'M'], ['S'], 'Silk']);
  assert.equal(p.variants, undefined, 'variant ids stay in the backend');
  await app.close();
});

const cart = (quantity: number) => ({ json: { data: { cartCreate: { userErrors: [], warnings: [], cart: { id: 'gid://shopify/Cart/abc?key=1', checkoutUrl: 'https://yaffah-test.myshopify.com/cart/c/abc', lines: { nodes: [{ quantity, merchandise: { id: 'gid://shopify/ProductVariant/M' } }] } } } } } });

test('checkout makes a Shopify cart and passes on the shopper address', async () => {
  let sent: any, buyer: string | null = null;
  outside((_u, b, h) => { if (!b.query.includes('cartCreate')) return page(node('one')); sent = b.variables.input; buyer = h.get('Shopify-Storefront-Buyer-IP'); return cart(2); });
  const app = await start(ENV);
  const r = await app.call('POST', '/checkout', { lines: [{ id: 'one', size: 'M', qty: 2, price: 1 }], giftNote: 'With love' });
  assert.equal(r.status, 200);
  assert.equal(r.body.url, 'https://yaffah-test.myshopify.com/cart/c/abc');
  assert.deepEqual(sent.lines, [{ merchandiseId: 'gid://shopify/ProductVariant/M', quantity: 2 }]);
  assert.match(buyer!, /^10\.0\.0\./);
  assert.equal((await app.call('POST', '/checkout', { lines: [{ id: 'one', size: 'S', qty: 1 }] })).status, 409, 'sold out size');
  await app.close();
});

test('checkout stops when Shopify has fewer than asked for', async () => {
  outside((_u, b) => b.query.includes('cartCreate') ? cart(1) : page(node('one')));
  const app = await start(ENV);
  assert.equal((await app.call('POST', '/checkout', { lines: [{ id: 'one', size: 'M', qty: 2 }] })).status, 409);
  await app.close();
});

test('a paid cart is reported as closed', async () => {
  outside(() => ({ json: { data: { cart: null } } }));
  const app = await start(ENV);
  assert.deepEqual((await app.call('POST', '/checkout/status', { cartId: 'gid://shopify/Cart/abc?key=1' })).body, { open: false });
  await app.close();
});

test('orders need the right number and the right email', async () => {
  outside(url => url.pathname.endsWith('access_token') ? { json: { access_token: 'adm', expires_in: 86399 } } : { json: { data: { orders: { nodes: [{
    name: '#1001', email: 'Asha@example.com', processedAt: '2026-12-01T00:00:00Z', cancelledAt: null, displayFulfillmentStatus: 'FULFILLED',
    currentTotalPriceSet: { shopMoney: { amount: '42000.0', currencyCode: 'INR' } }, lineItems: { nodes: [{ title: 'Silk Kaftan', variantTitle: 'M', quantity: 1 }] },
    fulfillments: [{ displayStatus: 'IN_TRANSIT', trackingInfo: [{ company: 'Blue Dart', number: '1', url: 'javascript:alert(1)' }] }] }] } } } });
  const app = await start(ENV);
  const ok = await app.call('POST', '/orders/track', { number: '#1001', email: 'asha@example.com' });
  assert.equal(ok.body.status, 'In transit');
  assert.equal(ok.body.tracking[0].url, null, 'only web links are passed on');
  const wrongEmail = await app.call('POST', '/orders/track', { number: '1001', email: 'other@example.com' });
  const wrongNumber = await app.call('POST', '/orders/track', { number: '1002', email: 'asha@example.com' });
  assert.equal(wrongEmail.status, 404);
  assert.deepEqual(wrongEmail.body, wrongNumber.body);
  assert.equal((await app.call('POST', '/orders/track', { number: '1001" OR name:"1', email: 'a@b.co' })).status, 400);
  await app.close();
});

test('without Shopify the placeholder catalogue is served and checkout says so', async () => {
  const app = await start();
  const c = await app.call('GET', '/catalogue');
  assert.deepEqual([c.body.source, c.body.products.length], ['placeholder', 33]);
  assert.equal((await app.call('POST', '/checkout', { lines: [{ id: 'p1', size: 'M', qty: 1 }] })).status, 501);
  await app.close();
});

test('settings are checked at start, and never print a secret', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production', BACKEND_KEY: 'shortsecret' }), (e: Error) => /BACKEND_KEY/.test(e.message) && !/shortsecret/.test(e.message));
  assert.throws(() => loadConfig({ SHOPIFY_STORE: 'yaffah.co', SHOPIFY_STOREFRONT_TOKEN: 'x' }), /myshopify/);
});
