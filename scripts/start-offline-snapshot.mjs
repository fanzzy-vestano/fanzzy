// Serve the existing saved catalog without a database, seed, migration or live credential.
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { buildSanitizedLocalTestEnv, buildVinextDevArgs, validateLocalTestEnv } from './dev-test.mjs';
import { createOfflineSnapshotHandler } from './offline-snapshot-proxy.mjs';
import { offlinePreviewData } from './offline-preview-data.mjs';

const root = resolve(import.meta.dirname, '..');
const snapshotFile = join(root, '.local-real-preview/snapshot.json');
const source = readFileSync(snapshotFile);
const snapshot = JSON.parse(source.toString('utf8'));
if (snapshot.products?.length !== 832 || new Set(snapshot.products.map(product => product.sku)).size !== 832) throw Error('Expected the approved 832-product offline snapshot.');
const readOptional = file => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
const orderCopy = readOptional(join(root, '.local-real-preview/orders-current.json'));
const productImageCopy = readOptional(join(root, '.local-real-preview/product-images-current.json'));
const imageDirectory = join(root, '.local-real-preview/images');
const preview = offlinePreviewData(snapshot, { orderCopy, productImageCopy, imageManifest: readOptional(join(imageDirectory, 'manifest.json')), imageDirectory });
const origin = 'http://127.0.0.1:3036';
const secret = () => randomBytes(32).toString('base64url');
const env = buildSanitizedLocalTestEnv({
  NEXT_PUBLIC_SUPABASE_URL: `${origin}/local-db`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: `offline-public-${secret()}`,
  SUPABASE_SERVICE_ROLE_KEY: secret(), ADMIN_AUTH_SECRET: secret(), CUSTOMER_AUTH_SECRET: secret(), VENDOR_AUTH_SECRET: secret(),
  ADMIN_LOGIN_EMAIL: 'snapshot-admin@fanzzy.test', ADMIN_LOGIN_PASSWORD: 'FanzzySnapshot3036!', POS_ACCESS_PASSWORD: 'view-only',
  RAZORPAY_KEY_ID: 'rzp_test_offline_disabled', RAZORPAY_KEY_SECRET: 'offline-payments-disabled', DELHIVERY_MODE: 'mock', LOCAL_TEST_OTP_CODE: '000000',
  FANZZY_DATA_MODE: 'live-read-only', NEXT_PUBLIC_FANZZY_DATA_MODE: 'live-read-only',
  FANZZY_LOCAL_LIVE_READ_ONLY: '1', FANZZY_LOCAL_OFFLINE_SNAPSHOT: '1', FANZZY_LOCAL_AUDIT: '1',
  FANZZY_LOCAL_DATABASE_PORT: '54348', FANZZY_LOCAL_APP_ORIGIN: origin, FANZZY_SNAPSHOT_CAPTURED_AT: snapshot.capturedAt,
  FANZZY_ORDERS_CAPTURED_AT: orderCopy?.capturedAt || snapshot.capturedAt,
});
env.NEXT_PUBLIC_SUPABASE_URL = env.SUPABASE_URL = `${origin}/local-db`;
env.NODE_OPTIONS = `--require "${resolve(root, 'scripts/live-readonly-network.cjs').replaceAll('\\', '/')}"`;
const errors = validateLocalTestEnv(env);
if (errors.length) throw Error(errors.join('\n'));
await import('./live-readonly-network.cjs');
const { handler } = createOfflineSnapshotHandler({ snapshot: preview.snapshot, origin, publicKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY, adminSecret: env.ADMIN_AUTH_SECRET });
const proxy = createServer((request, response) => { if (!preview.serveImage(request, response)) void handler(request, response); });
await new Promise((ok, fail) => { proxy.once('error', fail); proxy.listen(54348, '127.0.0.1', ok); });
const isolatedEnv = mkdtempSync(join(tmpdir(), 'fanzzy-offline-snapshot-'));
const app = spawn(process.execPath, buildVinextDevArgs(['--hostname', '127.0.0.1', '--port', '3036', '--strictPort'], isolatedEnv), { cwd: root, env, stdio: 'inherit', windowsHide: true });
mkdirSync(join(root, 'work/offline-snapshot-preview'), { recursive: true });
writeFileSync(join(root, 'work/offline-snapshot-preview/runtime.json'), JSON.stringify({ origin, adapterPort: 54348, mode: 'offline-snapshot-read-only', capturedAt: snapshot.capturedAt, ordersCapturedAt: orderCopy?.capturedAt || snapshot.capturedAt, imagesCapturedAt: productImageCopy?.capturedAt || snapshot.capturedAt, cachedImages: preview.imageCount, products: snapshot.products.length, snapshotSha256: createHash('sha256').update(source).digest('hex'), databaseStarted: false, productionConnected: false }, null, 2));
console.log(`Offline read-only preview: ${origin}/admin · 832 saved products · ${snapshot.capturedAt}`);
let stopping = false;
const stop = () => { if (stopping) return; stopping = true; app.kill(); proxy.close(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
app.once('error', error => { console.error(error.message); stop(); process.exitCode = 1; });
app.once('exit', code => { proxy.close(); process.exitCode = code || 0; });
