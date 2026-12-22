import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { localSandboxStorage } from '../scripts/local-sandbox-storage.mjs';
import { startLocalDatabase } from '../scripts/local-database.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6Q2YAAAAASUVORK5CYII=', 'base64');
const uploadPath = '/storage/v1/object/fanzzy-assets/products/local-image.png';
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'fanzzy-local-upload-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const handler = localSandboxStorage(directory);
  const invoke = async (path, method = 'GET', body = Buffer.alloc(0), admin = false, headers = {}) => {
    const request = Readable.from([body]); Object.assign(request, { method, headers });
    const result = {};
    result.handled = await handler(request, {
      writeHead(status, responseHeaders) { result.status = status; result.headers = responseHeaders; },
      end(bytes) { result.body = bytes; },
    }, { admin, url: new URL(path, 'http://127.0.0.1') });
    return result;
  };
  return { directory, invoke };
}
test('sandbox uploads require admin and never write unauthenticated files', async t => {
  const { directory, invoke } = fixture(t);
  assert.equal((await invoke(uploadPath, 'POST', png)).status, 403);
  assert.deepEqual(readdirSync(directory), []);
});
test('local raw image upload persists and serves identical bytes with safe headers', async t => {
  const { directory, invoke } = fixture(t);
  assert.equal((await invoke(uploadPath, 'POST', png, true)).status, 200);
  assert.deepEqual(readFileSync(join(directory, 'products-local-image.png')), png);
  const result = await invoke(uploadPath.replace('/object/', '/object/public/'));
  assert.equal(result.status, 200); assert.deepEqual(result.body, png);
  assert.equal(result.headers['content-type'], 'image/png');
  assert.equal(result.headers['x-content-type-options'], 'nosniff');
  assert.equal((await invoke(uploadPath.replace('/object/', '/object/public/'), 'HEAD')).body, undefined);
});
test('Supabase browser multipart uploads work locally', async t => {
  const { invoke } = fixture(t);
  const form = new FormData(); form.append('cacheControl', '31536000'); form.append('', new Blob([png], { type: 'image/png' }), 'test.png');
  const request = new Request('http://localhost/upload', { method: 'POST', body: form });
  const result = await invoke(uploadPath, 'POST', Buffer.from(await request.arrayBuffer()), true, { 'content-type': request.headers.get('content-type') });
  assert.equal(result.status, 200);
});
test('local storage rejects invalid paths, executable bytes and public writes', async t => {
  const { directory, invoke } = fixture(t);
  assert.equal((await invoke(uploadPath.replace('local-image.png', '..%2Fescape.png'), 'POST', png, true)).status, 400);
  assert.equal((await invoke(uploadPath, 'POST', Buffer.from('<script>bad</script>'), true)).status, 400);
  assert.equal((await invoke(uploadPath.replace('/object/', '/object/public/'), 'POST', png, true)).status, 405);
  assert.equal((await invoke('/unrelated')).handled, false);
  assert.deepEqual(readdirSync(directory), []);
});
test('sandbox import rejects production endpoints and shared snapshot database directories before database startup', async () => {
  await assert.rejects(startLocalDatabase({ FANZZY_ENV: 'production', NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid' }), /loopback/);
  await assert.rejects(startLocalDatabase({ FANZZY_ENV: 'local-test', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3038/local-db', FANZZY_DATA_MODE: 'production-snapshot', FANZZY_LOCAL_DATABASE_DIRECTORY: '.local-real-preview' }, { snapshot: { version: 1 } }), /own local database/);
});
