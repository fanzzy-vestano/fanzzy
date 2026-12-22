import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const imageOrigin = 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co';
export const missingImageSkus = ['FZ-BRAC-630', 'FZ-COMB-831', 'FZ-GOLD-826', 'FZ-GOLD-827', 'FZ-PINK-828', 'FZ-PUFF-829', 'FZ-SMAL-830'];
export function withProductImageCopy(snapshot, copy) {
  const saved = structuredClone(snapshot);
  if (!copy) return saved;
  const existingSkus = new Set(saved.products.map(product => product.sku));
  if (copy.version !== 1 || copy.source !== 'production-product-images-read-only' || !Array.isArray(copy.products)
    || copy.products.some(row => !existingSkus.has(row.sku) || Object.keys(row).some(key => !['sku', 'image', 'hover_image'].includes(key))
      || ['image', 'hover_image'].some(key => row[key] != null && typeof row[key] !== 'string'))
    || new Set(copy.products.map(row => row.sku)).size !== copy.products.length) throw Error('Invalid local product image copy');
  const rows = new Map(copy.products.map(row => [row.sku, row]));
  saved.products = saved.products.map(product => {
    const images = rows.get(product.sku);
    return images ? { ...product, ...Object.fromEntries(['image', 'hover_image'].filter(key => Object.hasOwn(images, key)).map(key => [key, images[key]])) } : product;
  });
  if (copy.variantImages) {
    const setting = saved.settings.find(row => row.key === 'product_variants');
    const variants = setting ? (typeof setting.value === 'string' ? JSON.parse(setting.value) : setting.value) : {};
    for (const [sku, images] of Object.entries(copy.variantImages)) {
      if (!existingSkus.has(sku) || !Array.isArray(images)) throw Error('Invalid local variant image copy');
      const indexes = new Set();
      for (const image of images) {
        const original = variants[sku]?.[image.index];
        if (Object.keys(image).some(key => !['index', 'name', 'size', 'image'].includes(key)) || !Number.isSafeInteger(image.index)
          || image.index < 0 || indexes.has(image.index) || !original || String(original.name || '') !== image.name
          || String(original.size || '') !== image.size || (image.image != null && typeof image.image !== 'string')) throw Error('Invalid local variant image copy');
        indexes.add(image.index);
        original.image = image.image;
      }
    }
    if (setting) setting.value = typeof setting.value === 'string' ? JSON.stringify(variants) : variants;
  }
  return saved;
}
export function publicImageUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === imageOrigin && !url.username && !url.password && !url.search && !url.hash
      && url.pathname.startsWith('/storage/v1/object/public/fanzzy-assets/')
      && /\.(jpe?g|png|webp|avif)$/i.test(url.pathname);
  } catch { return false; }
}
export function mapSavedValues(value, mapString) {
  if (typeof value === 'string') {
    if (value.startsWith('[') || value.startsWith('{')) {
      try {
        let changed = false;
        const mapped = mapSavedValues(JSON.parse(value), string => {
          const replacement = mapString(string);
          if (replacement !== string) changed = true;
          return replacement;
        });
        return changed ? JSON.stringify(mapped) : value;
      } catch { /* ordinary string */ }
    }
    return mapString(value);
  }
  if (Array.isArray(value)) return value.map(item => mapSavedValues(item, mapString));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapSavedValues(item, mapString)]));
  return value;
}
export function savedImageUrls(snapshot) {
  const urls = new Set();
  mapSavedValues(snapshot, value => { if (publicImageUrl(value)) urls.add(value); return value; });
  return [...urls];
}
export const imageHash = url => createHash('sha256').update(url).digest('hex');
export const validImageFile = file => typeof file === 'string' && /^[a-f0-9]{64}(?:-[a-f0-9]{64})?\.(jpeg|png|webp|avif)$/.test(file);
export const imageFileMatches = (file, url) => validImageFile(file) && (file.startsWith(imageHash(url) + '.') || file.startsWith(imageHash(url) + '-'));
export function imageType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (bytes.toString('ascii', 4, 8) === 'ftyp' && /avif|avis/.test(bytes.toString('ascii', 8, 32))) return 'avif';
  throw Error('Unsupported image bytes');
}
export function offlinePreviewData(snapshot, { orderCopy, productImageCopy, imageManifest = {}, imageDirectory } = {}) {
  let saved = withProductImageCopy(snapshot, productImageCopy);
  if (orderCopy) {
    if (orderCopy.version !== 1 || orderCopy.source !== 'production-orders-read-only' || !Array.isArray(orderCopy.settings)
      || orderCopy.settings.some(row => row.key !== 'orders' && !row.key.startsWith('deleted-order:'))) throw Error('Invalid local order copy');
    const value = orderCopy.settings.find(row => row.key === 'orders')?.value;
    if (!Array.isArray(typeof value === 'string' ? JSON.parse(value) : value)) throw Error('Invalid saved orders');
    saved.settings = saved.settings.filter(row => row.key !== 'orders' && !row.key.startsWith('deleted-order:')).concat(structuredClone(orderCopy.settings));
  }
  // Preserve the live order array, including records with older history-removal
  // markers. Those markers do not cancel sales or reverse their payments.
  const images = new Map();
  for (const url of savedImageUrls(saved)) {
    const file = imageManifest[url];
    if (imageFileMatches(file, url) && imageDirectory && existsSync(join(imageDirectory, file))) images.set(url, file);
  }
  saved = mapSavedValues(saved, value => images.has(value) ? `/images/offline-snapshot/${images.get(value)}` : value);
  const files = new Set(images.values());
  const serveImage = (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (!path.startsWith('/images/')) return false;
    const file = path.slice('/images/'.length);
    if (!['GET', 'HEAD'].includes(request.method) || !files.has(file)) { response.writeHead(403); response.end(); return true; }
    const bytes = readFileSync(join(imageDirectory, file));
    const type = imageType(bytes);
    response.writeHead(200, { 'content-type': `image/${type}`, 'content-length': bytes.length, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : bytes);
    return true;
  };
  return { snapshot: saved, serveImage, imageCount: images.size };
}
