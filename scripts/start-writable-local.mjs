// Creates a writable COPY of existing local files. No production credentials or requests.
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { buildSanitizedLocalTestEnv, buildVinextDevArgs, validateLocalTestEnv } from './dev-test.mjs';
import { offlinePreviewData } from './offline-preview-data.mjs';
import { startLocalDatabase } from './local-database.mjs';
import { localSandboxStorage } from './local-sandbox-storage.mjs';

const root = resolve(import.meta.dirname, '..');
const directory = join(root, '.local-writable-sandbox');
mkdirSync(directory, { recursive: true });
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const saved = join(root, '.local-real-preview');
const sourceFiles = ['snapshot.json', 'orders-current.json', 'product-images-current.json'];
const sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, createHash('sha256').update(readFileSync(join(saved, file))).digest('hex')]));
const snapshot = read(join(saved, 'snapshot.json'));
if (snapshot.products?.length !== 832 || new Set(snapshot.products.map(product => product.sku)).size !== 832) throw Error('Expected the saved 832-product local copy. No remote refresh is performed.');
const preview = offlinePreviewData(snapshot, {
  orderCopy: read(join(saved, 'orders-current.json')), productImageCopy: read(join(saved, 'product-images-current.json')),
  imageManifest: read(join(saved, 'images/manifest.json')), imageDirectory: join(saved, 'images'),
});
// Only the new writable copy gets local checkout defaults. Sources stay intact.
for (const [key, value] of Object.entries({
  payment_methods: { online: false, cod: true, codCharge: 0, provider: 'Razorpay' },
  delivery_charge: { enabled: true, amount: 30, freeAboveEnabled: true, freeAbove: 500 },
  pickup_hubs: [{ id: 'local-sandbox-counter', name: 'Local sandbox counter', place: 'Local simulation', active: true }],
})) {
  preview.snapshot.settings = preview.snapshot.settings.filter(row => row.key !== key);
  preview.snapshot.settings.push({ key, value: JSON.stringify(value) });
}
const origin = 'http://127.0.0.1:3038';
const secretFile = join(directory, 'local-secrets.json');
if (!existsSync(secretFile)) writeFileSync(secretFile, JSON.stringify(Object.fromEntries(['publicKey', 'serviceKey', 'adminSecret', 'customerSecret', 'vendorSecret'].map(key => [key, randomBytes(32).toString('base64url')]))));
const secrets = read(secretFile);
const env = buildSanitizedLocalTestEnv({
  NEXT_PUBLIC_SUPABASE_URL: `${origin}/local-db`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secrets.publicKey,
  SUPABASE_SERVICE_ROLE_KEY: secrets.serviceKey, ADMIN_AUTH_SECRET: secrets.adminSecret, CUSTOMER_AUTH_SECRET: secrets.customerSecret, VENDOR_AUTH_SECRET: secrets.vendorSecret,
  ADMIN_LOGIN_EMAIL: 'sandbox-admin@fanzzy.test', ADMIN_LOGIN_PASSWORD: 'FanzzyLocal3038!', POS_ACCESS_PASSWORD: 'local-sandbox',
  RAZORPAY_KEY_ID: 'rzp_test_local_disabled', RAZORPAY_KEY_SECRET: 'local-disabled', DELHIVERY_MODE: 'mock', LOCAL_TEST_OTP_CODE: '000000',
  FANZZY_DATA_MODE: 'production-snapshot', NEXT_PUBLIC_FANZZY_DATA_MODE: 'production-snapshot',
  FANZZY_LOCAL_WRITABLE_SANDBOX: '1', FANZZY_LOCAL_OFFLINE_SNAPSHOT: '1', FANZZY_LOCAL_AUDIT: '1',
  FANZZY_LOCAL_DATABASE_DIRECTORY: '.local-writable-sandbox', FANZZY_LOCAL_POSTGRES_PORT: '56438',
  FANZZY_LOCAL_DATABASE_PORT: '54349', FANZZY_LOCAL_APP_ORIGIN: origin,
});
env.NEXT_PUBLIC_SUPABASE_URL = env.SUPABASE_URL = `${origin}/local-db`;
env.NODE_OPTIONS = `--require "${resolve(root, 'scripts/live-readonly-network.cjs').replaceAll('\\', '/')}"`;
const errors = validateLocalTestEnv(env);
if (errors.length) throw Error(errors.join('\n'));
await import('./live-readonly-network.cjs');
const database = await startLocalDatabase(env, { snapshot: preview.snapshot, serveImage: preview.serveImage, storage: localSandboxStorage(join(directory, 'uploads')) });
const isolatedEnv = mkdtempSync(join(tmpdir(), 'fanzzy-writable-local-'));
const app = spawn(process.execPath, buildVinextDevArgs(['--hostname', '127.0.0.1', '--port', '3038', '--strictPort'], isolatedEnv), { cwd: root, env, stdio: 'inherit', windowsHide: true });
writeFileSync(join(directory, 'runtime.json'), JSON.stringify({ origin, adapterPort: 54349, postgresPort: 56438, mode: 'writable-local-copy', baselineProducts: 832, sourceHashes, productionConnected: false, onlinePayments: false, otp: 'local-test', dataDirectory: directory }, null, 2));
console.log(`Writable local sandbox: ${origin}/admin · customer shop ${origin}/ · local OTP 000000 · COD simulation only`);
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; app.kill(); await database.stop(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
app.once('error', error => { console.error(error); process.exitCode = 1; void stop(); });
app.once('exit', code => { process.exitCode = code || 0; void stop(); });
