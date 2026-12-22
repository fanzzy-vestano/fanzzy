// Explicitly authorized public GET downloads. No environment file, auth or DB access.
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { savedImageUrls, imageHash, imageType, imageFileMatches, withProductImageCopy } from './offline-preview-data.mjs';

const root = resolve(import.meta.dirname, '..');
const directory = join(root, '.local-real-preview/images');
const manifestFile = join(directory, 'manifest.json');
const imageCopyFile = join(root, '.local-real-preview/product-images-current.json');
const imageCopy = existsSync(imageCopyFile) ? JSON.parse(readFileSync(imageCopyFile, 'utf8')) : undefined;
const snapshot = withProductImageCopy(JSON.parse(readFileSync(join(root, '.local-real-preview/snapshot.json'), 'utf8')), imageCopy);
const refresh = process.argv.includes('--refresh-current') ? new Set(savedImageUrls({ products: imageCopy?.products || [], variants: imageCopy?.variantImages || {} })) : new Set();
const orderFile = join(root, '.local-real-preview/orders-current.json');
if (existsSync(orderFile)) snapshot.settings.push(...JSON.parse(readFileSync(orderFile, 'utf8')).settings);
const urls = savedImageUrls(snapshot);
mkdirSync(directory, { recursive: true });
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
const failures = [];
let cursor = 0, completed = 0, downloadedBytes = 0;
const checkpoint = () => writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
async function worker() {
  while (cursor < urls.length) {
    const url = urls[cursor++];
    if (refresh.has(url) || !(imageFileMatches(manifest[url], url) && existsSync(join(directory, manifest[url])))) {
      let error;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30000), headers: { accept: 'image/jpeg,image/png,image/webp,image/avif' } });
          if (!response.ok) throw Error(`HTTP ${response.status}`);
          if (Number(response.headers.get('content-length')) > 20_000_000) throw Error('Image too large');
          const chunks = []; let length = 0;
          for await (const chunk of response.body) { length += chunk.length; if (length > 20_000_000) throw Error('Image too large'); chunks.push(chunk); }
          const bytes = Buffer.concat(chunks), type = imageType(bytes), file = `${imageHash(url)}-${createHash('sha256').update(bytes).digest('hex')}.${type}`;
          writeFileSync(join(directory, file), bytes);
          manifest[url] = file; downloadedBytes += bytes.length; error = null; break;
        } catch (failure) { error = failure.message; }
      }
      if (error) failures.push({ hash: imageHash(url), error });
    }
    completed++;
    if (completed % 100 === 0 || completed === urls.length) { checkpoint(); console.log(JSON.stringify({ completed, total: urls.length, cached: Object.keys(manifest).length, failures: failures.length, downloadedMB: Math.round(downloadedBytes / 1e6) })); }
  }
}
console.log(`Caching ${urls.length} saved public image URLs using GET only.`);
await Promise.all(Array.from({ length: 6 }, worker));
checkpoint();
writeFileSync(join(directory, 'download-report.json'), JSON.stringify({ capturedAt: new Date().toISOString(), total: urls.length, cached: urls.filter(url => manifest[url]).length, downloadedBytes, failures }, null, 2));
