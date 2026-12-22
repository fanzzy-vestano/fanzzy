import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { imageType } from './offline-preview-data.mjs';

// Only the isolated local launcher installs this handler. Never a remote bucket.
export function localSandboxStorage(directory) {
  mkdirSync(directory, { recursive: true });
  return async (request, response, { admin, url }) => {
    if (!url.pathname.startsWith('/storage/v1/')) return false;
    const send = (status, value) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(value)); };
    const match = url.pathname.match(/^\/storage\/v1\/object\/(public\/)?fanzzy-assets\/(products|homepage|categories|collections|vendors|exchange-requests)\/([a-zA-Z0-9-]+\.(?:jpe?g|png|webp|avif))$/);
    if (!match) { send(400, { message: 'Invalid local image path' }); return true; }
    const [, publicPath, folder, name] = match;
    const file = join(directory, `${folder}-${name}`);
    if (['GET', 'HEAD'].includes(request.method) && publicPath) {
      if (!existsSync(file)) { send(404, { message: 'Local image not found' }); return true; }
      const bytes = readFileSync(file);
      response.writeHead(200, { 'content-type': `image/${imageType(bytes)}`, 'content-length': bytes.length, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=86400' });
      response.end(request.method === 'HEAD' ? undefined : bytes);
      return true;
    }
    if (request.method !== 'POST' || publicPath) { send(405, { message: 'Local image method unsupported' }); return true; }
    if (!admin) { send(403, { message: 'Admin sign-in required for local image upload' }); return true; }
    const chunks = []; let length = 0;
    for await (const chunk of request) {
      length += chunk.length;
      if (length > 21 * 1024 * 1024) { send(413, { message: 'Local image is too large' }); return true; }
      chunks.push(chunk);
    }
    let bytes = Buffer.concat(chunks);
    if (String(request.headers['content-type']).startsWith('multipart/form-data')) {
      const form = await new Request('http://localhost/upload', { method: 'POST', headers: { 'content-type': request.headers['content-type'] }, body: bytes }).formData();
      const image = [...form.values()].find(value => typeof value !== 'string' && typeof value.arrayBuffer === 'function');
      if (!image) { send(400, { message: 'Image file required' }); return true; }
      bytes = Buffer.from(await image.arrayBuffer());
    }
    try { imageType(bytes); } catch { send(400, { message: 'Use a PNG, JPG, WebP or AVIF image' }); return true; }
    writeFileSync(file, bytes);
    send(200, { Key: `fanzzy-assets/${folder}/${name}`, Id: name });
    return true;
  };
}
