import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicImageUrl, savedImageUrls, imageHash, imageType, offlinePreviewData, withProductImageCopy, imageFileMatches } from '../scripts/offline-preview-data.mjs';

const image = 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co/storage/v1/object/public/fanzzy-assets/products/fixture.jpeg';
const jpeg = Buffer.from([255, 216, 255, 224, 1, 2, 3]);
const fixture = () => ({ products: [{ sku: 'LOCAL', price: '55.50', stock: 4, image }], settings: [{ key: 'orders', value: JSON.stringify([{ id: 'OLD', total: '55.50', items: [{ image }] }]) }, { key: 'product_pricing', value: '{"LOCAL":{"cost":20}}' }] });

test('public image enumeration excludes private storage, alternate hosts, credentials and signed URLs', () => {
  assert.equal(publicImageUrl(image), true);
  for (const url of [image.replace('/public/', '/private/'), image.replace('pdrcrkxeyqxqgpwfxqpu', 'other'), image + '?token=secret', image.replace('https://', 'https://user:pass@'), image.replace('.jpeg', '.svg'), 'file:///tmp/fixture.jpeg']) assert.equal(publicImageUrl(url), false, url);
  assert.deepEqual(savedImageUrls(fixture()), [image]);
});
test('offline image overlay serves exact local bytes and preserves prices, stock and original records', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fanzzy-image-fixture-'));
  try {
    const source = fixture(), before = structuredClone(source), file = `${imageHash(image)}.jpeg`;
    writeFileSync(join(directory, file), jpeg);
    const result = offlinePreviewData(source, { imageManifest: { [image]: file }, imageDirectory: directory });
    assert.equal(result.imageCount, 1);
    assert.equal(result.snapshot.products[0].image, `/images/offline-snapshot/${file}`);
    assert.equal(JSON.parse(result.snapshot.settings[0].value)[0].items[0].image, result.snapshot.products[0].image);
    assert.equal(result.snapshot.products[0].price, before.products[0].price);
    assert.equal(result.snapshot.products[0].stock, before.products[0].stock);
    assert.deepEqual(source, before);
    const request = (method, path) => {
      const output = {};
      assert.equal(result.serveImage({ method, url: path }, { writeHead(status, headers) { output.status = status; output.headers = headers; }, end(bytes) { output.bytes = bytes; } }), true);
      return output;
    };
    const response = request('GET', `/images/${file}`);
    assert.equal(response.status, 200); assert.deepEqual(response.bytes, jpeg);
    assert.equal(response.headers['content-type'], 'image/jpeg');
    assert.equal(request('HEAD', `/images/${file}`).bytes, undefined);
    assert.equal(request('POST', `/images/${file}`).status, 403);
    assert.equal(request('GET', '/images/unknown.jpeg').status, 403);
    assert.equal(request('GET', '/images/%2e%2e%2f.env').status, 403);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('local image manifest cannot expose another file or substitute a different saved URL', () => {
  const result = offlinePreviewData(fixture(), { imageManifest: { [image]: '../.env' }, imageDirectory: tmpdir() });
  assert.equal(result.imageCount, 0); assert.equal(result.snapshot.products[0].image, image);
  assert.throws(() => imageType(Buffer.from('<html>bad response</html>')), /Unsupported/);
});
test('current local order overlay retains exact source order fields and tombstones without replacing catalog prices', () => {
  const source = fixture(), before = structuredClone(source);
  const current = [{ id: 'NEW', total: '125.00', paymentStatus: 'paid', items: [{ sku: 'LOCAL', price: '125.00' }], _quote: { settings: { payment_methods: '{ "cod": true, "online": false }' } } }];
  const copy = { version: 1, source: 'production-orders-read-only', settings: [{ key: 'orders', value: JSON.stringify(current) }, { key: 'deleted-order:OLD', value: '{"order":{"id":"OLD"}}' }] };
  const copyBefore = structuredClone(copy), result = offlinePreviewData(source, { orderCopy: copy });
  assert.deepEqual(JSON.parse(result.snapshot.settings.find(row => row.key === 'orders').value), current);
  assert.deepEqual(result.snapshot.settings.find(row => row.key.startsWith('deleted-order:')), copy.settings[1]);
  assert.deepEqual(result.snapshot.products, before.products);
  assert.deepEqual(source, before); assert.deepEqual(copy, copyBefore);
  assert.throws(() => offlinePreviewData(source, { orderCopy: { ...copy, settings: [{ key: 'product_pricing', value: '{}' }] } }), /Invalid/);
});
test('local order reads preserve live sales even when history-removal markers match IDs or payment aliases', () => {
  const source = fixture();
  const copy = { version: 1, source: 'production-orders-read-only', settings: [
    { key: 'orders', value: JSON.stringify([{ id: 'KEEP', total: '125' }, { id: 'DELETED', total: '50' }, { id: 'ALIAS', razorpayPaymentId: 'pay_fixture', total: '70' }]) },
    { key: 'deleted-order:DELETED', value: JSON.stringify({ order: { id: 'DELETED', razorpayPaymentId: 'pay_fixture' }, deletedAt: '2026-12-20' }) },
  ] };
  const before = structuredClone(copy), result = offlinePreviewData(source, { orderCopy: copy });
  assert.deepEqual(JSON.parse(result.snapshot.settings.find(row => row.key === 'orders').value), JSON.parse(copy.settings[0].value));
  assert.deepEqual(result.snapshot.settings.find(row => row.key === 'deleted-order:DELETED'), copy.settings[1]);
  assert.deepEqual(copy, before);
});
test('the seven-product image copy changes image fields only and leaves all source records intact', () => {
  const source = fixture(); source.products.push({ sku: 'FZ-GOLD-826', price: 79, stock: 5, cost: 20, name: 'Fixture gold ring', image: '', hover_image: '' });
  const before = structuredClone(source);
  const copy = { version: 1, source: 'production-product-images-read-only', products: [{ sku: 'FZ-GOLD-826', image, hover_image: image }] };
  const copyBefore = structuredClone(copy), result = withProductImageCopy(source, copy);
  assert.deepEqual(result.products[0], before.products[0]);
  assert.deepEqual(result.products[1], { ...before.products[1], image, hover_image: image });
  assert.deepEqual(result.settings, before.settings);
  assert.deepEqual(source, before); assert.deepEqual(copy, copyBefore);
  assert.throws(() => withProductImageCopy(source, { ...copy, products: [{ ...copy.products[0], price: 0 }] }), /Invalid/);
  assert.throws(() => withProductImageCopy(source, { ...copy, products: [{ sku: 'OTHER', image }] }), /Invalid/);
});
test('all-product and variant image overlays preserve prices, stock, identities and order fields', () => {
  const source = fixture();
  source.settings.push({ key: 'product_variants', value: JSON.stringify({ LOCAL: [{ name: 'Rose gold', size: '7', image: '', stock: 9, price: 125, adjustments: { zoom: 1 } }] }) });
  const before = structuredClone(source);
  const copy = { version: 1, source: 'production-product-images-read-only', products: [{ sku: 'LOCAL', image, hover_image: '' }], variantImages: { LOCAL: [{ index: 0, name: 'Rose gold', size: '7', image }] } };
  const result = withProductImageCopy(source, copy);
  assert.deepEqual(result.products[0], { ...before.products[0], image, hover_image: '' });
  const previous = JSON.parse(before.settings.find(row => row.key === 'product_variants').value).LOCAL[0];
  const updated = JSON.parse(result.settings.find(row => row.key === 'product_variants').value).LOCAL[0];
  assert.deepEqual(updated, { ...previous, image });
  assert.deepEqual(result.settings.find(row => row.key === 'orders'), before.settings.find(row => row.key === 'orders'));
  assert.deepEqual(source, before);
  assert.throws(() => withProductImageCopy(source, { ...copy, variantImages: { LOCAL: [{ ...copy.variantImages.LOCAL[0], stock: 0 }] } }), /Invalid/);
  assert.throws(() => withProductImageCopy(source, { ...copy, variantImages: { LOCAL: [{ index: 0, name: 'Wrong', size: '7', image }] } }), /Invalid/);
});
test('content-addressed cached images retain source binding and use distinct paths for replaced bytes', () => {
  const hash = imageHash(image), first = `${hash}-${'a'.repeat(64)}.jpeg`, next = `${hash}-${'b'.repeat(64)}.jpeg`;
  assert.equal(imageFileMatches(first, image), true); assert.equal(imageFileMatches(next, image), true);
  assert.equal(imageFileMatches(first, image.replace('fixture.jpeg', 'other.jpeg')), false);
  assert.notEqual(first, next);
  assert.equal(imageFileMatches('../.env', image), false);
  assert.equal(imageFileMatches(`${hash}.jpeg`, image), true);
});
