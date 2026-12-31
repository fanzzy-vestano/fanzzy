// Creates a writable COPY of existing local files. No production credentials or requests.
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { buildSanitizedLocalTestEnv, buildVinextDevArgs, validateLocalTestEnv } from './dev-test.mjs';
import { offlinePreviewData } from './offline-preview-data.mjs';
import { startLocalDatabase } from './local-database.mjs';
import { localSandboxStorage } from './local-sandbox-storage.mjs';
import { localRazorpayTestConfig } from './local-razorpay-test-config.mjs';
import { localRazorpayXTestConfig } from './local-razorpayx-test-config.mjs';
import { localOrderViewConfig } from './local-order-view-config.mjs';
import { localCompiledDirectory, startLocalCompiledProxy } from './local-compiled-preview.mjs';

const root = resolve(import.meta.dirname, '..');
const compiledDirectory = localCompiledDirectory(root);
const razorpayTest = localRazorpayTestConfig(root);
const razorpayXTest = localRazorpayXTestConfig(root);
if (razorpayXTest.enabled && !razorpayTest.enabled) throw Error('RazorpayX Test Mode requires the local Razorpay test proxy.');
const availableLocalPort = async (first, last, excluded = new Set()) => {
  for (let port = first; port <= last; port++) {
    if (excluded.has(port)) continue;
    const available = await new Promise(resolve => {
      const probe = createServer();
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (available) return port;
  }
  throw Error(`No local port is available between ${first} and ${last}.`);
};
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
  payment_methods: { online: razorpayTest.enabled, cod: true, codCharge: 0, provider: 'Razorpay' },
  delivery_charge: { enabled: true, amount: 30, freeAboveEnabled: true, freeAbove: 500 },
  pickup_hubs: [{ id: 'local-sandbox-counter', name: 'Local sandbox counter', place: 'Local simulation', active: true }],
})) {
  preview.snapshot.settings = preview.snapshot.settings.filter(row => row.key !== key);
  preview.snapshot.settings.push({ key, value: JSON.stringify(value) });
}
// Keep one browser origin for cookies, local database requests and fresh assets.
// The previous numeric host retained an obsolete development module cache.
const appPort = compiledDirectory ? 3038 : await availableLocalPort(3038, 3048);
const databasePort = await availableLocalPort(56438, 56448);
const paymentProxyPort = razorpayTest.enabled ? await availableLocalPort(54350, 54369) : null;
const adapterPort = await availableLocalPort(54349, 54369, new Set(paymentProxyPort ? [paymentProxyPort] : []));
const origin = `http://127.0.0.1:${appPort}`;
const secretFile = join(directory, 'local-secrets.json');
if (!existsSync(secretFile)) writeFileSync(secretFile, JSON.stringify(Object.fromEntries(['publicKey', 'serviceKey', 'adminSecret', 'customerSecret', 'vendorSecret'].map(key => [key, randomBytes(32).toString('base64url')]))));
const secrets = read(secretFile);
const env = buildSanitizedLocalTestEnv({
  NEXT_PUBLIC_SUPABASE_URL: `${origin}/local-db`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secrets.publicKey,
  SUPABASE_SERVICE_ROLE_KEY: secrets.serviceKey, ADMIN_AUTH_SECRET: secrets.adminSecret, CUSTOMER_AUTH_SECRET: secrets.customerSecret, VENDOR_AUTH_SECRET: secrets.vendorSecret,
  ADMIN_LOGIN_EMAIL: 'sandbox-admin@fanzzy.test', ADMIN_LOGIN_PASSWORD: 'FanzzyLocal3038!', POS_ACCESS_PASSWORD: 'local-sandbox',
  RAZORPAY_KEY_ID: razorpayTest.enabled ? razorpayTest.keyId : 'rzp_test_local_disabled',
  RAZORPAY_KEY_SECRET: razorpayTest.enabled ? razorpayTest.keySecret : 'local-disabled', DELHIVERY_MODE: 'mock', LOCAL_TEST_OTP_CODE: '000000',
  ...(razorpayXTest.enabled ? { RAZORPAYX_KEY_ID: razorpayXTest.keyId,
    RAZORPAYX_KEY_SECRET: razorpayXTest.keySecret, RAZORPAYX_ACCOUNT_NUMBER: razorpayXTest.accountNumber } : {}),
  FANZZY_DATA_MODE: 'production-snapshot', NEXT_PUBLIC_FANZZY_DATA_MODE: 'production-snapshot',
  FANZZY_LOCAL_WRITABLE_SANDBOX: '1', FANZZY_LOCAL_OFFLINE_SNAPSHOT: '1', FANZZY_LOCAL_AUDIT: '1',
  FANZZY_LOCAL_DATABASE_DIRECTORY: '.local-writable-sandbox', FANZZY_LOCAL_POSTGRES_PORT: String(databasePort),
  FANZZY_LOCAL_DATABASE_PORT: String(adapterPort), FANZZY_LOCAL_APP_ORIGIN: origin,
});
env.NEXT_PUBLIC_SUPABASE_URL = env.SUPABASE_URL = `${origin}/local-db`;
const orderView = localOrderViewConfig(root, env);
env.NEXT_PUBLIC_FANZZY_LOCAL_ORDER_VIEW = orderView.view;
env.NEXT_PUBLIC_FANZZY_COPIED_ORDER_IDS = orderView.copiedIds;
if (razorpayTest.enabled) {
  env.FANZZY_LOCAL_RAZORPAY_TEST = '1';
  env.NEXT_PUBLIC_FANZZY_LOCAL_RAZORPAY_TEST = '1';
  env.FANZZY_RAZORPAY_TEST_PROXY_URL = `http://127.0.0.1:${paymentProxyPort}`;
}
env.NODE_OPTIONS = `--require "${resolve(root, razorpayTest.enabled ? 'scripts/local-razorpay-test-network.cjs' : 'scripts/live-readonly-network.cjs').replaceAll('\\', '/')}"`;
const errors = validateLocalTestEnv(env);
if (errors.length) throw Error(errors.join('\n'));
let paymentProxy;
if (razorpayTest.enabled) {
  const proxyEnv = buildSanitizedLocalTestEnv({
    NEXT_PUBLIC_SUPABASE_URL: `${origin}/local-db`,
    FANZZY_LOCAL_APP_ORIGIN: origin, FANZZY_LOCAL_WRITABLE_SANDBOX: '1', FANZZY_LOCAL_RAZORPAY_TEST: '1',
    FANZZY_RAZORPAY_TEST_PROXY_URL: env.FANZZY_RAZORPAY_TEST_PROXY_URL,
    RAZORPAY_KEY_ID: razorpayTest.keyId, RAZORPAY_KEY_SECRET: razorpayTest.keySecret,
    ...(razorpayXTest.enabled ? { RAZORPAYX_KEY_ID: razorpayXTest.keyId,
      RAZORPAYX_KEY_SECRET: razorpayXTest.keySecret, RAZORPAYX_ACCOUNT_NUMBER: razorpayXTest.accountNumber } : {}),
  });
  paymentProxy = spawn(process.execPath, [resolve(root, 'scripts/razorpay-test-proxy.mjs')], { cwd: root, env: proxyEnv, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  await new Promise((ready, fail) => {
    const timeout = setTimeout(() => { paymentProxy.kill(); fail(Error('Razorpay test proxy did not start.')); }, 15000);
    paymentProxy.once('message', message => { if (message?.ready) { clearTimeout(timeout); ready(); } });
    paymentProxy.once('error', error => { clearTimeout(timeout); fail(error); });
    paymentProxy.once('exit', () => { clearTimeout(timeout); fail(Error('Razorpay test proxy stopped.')); });
  });
}
await import('./live-readonly-network.cjs');
let database;
try { database = await startLocalDatabase(env, { snapshot: preview.snapshot, serveImage: preview.serveImage, storage: localSandboxStorage(join(directory, 'uploads')) }); }
catch (error) { paymentProxy?.kill(); throw error; }
const isolatedEnv = mkdtempSync(join(tmpdir(), 'fanzzy-writable-local-'));
const app = spawn(process.execPath, compiledDirectory
  ? [resolve(root,'node_modules/vinext/dist/cli.js'),'start','--hostname','127.0.0.1','--port','3039']
  : buildVinextDevArgs(['--hostname', '127.0.0.1', '--port', String(appPort), '--strictPort'], isolatedEnv),
{ cwd: compiledDirectory || root, env: compiledDirectory ? {...env,NODE_ENV:'production'} : env, stdio: 'inherit', windowsHide: true });
const compiledProxy = compiledDirectory ? await startLocalCompiledProxy(env,compiledDirectory) : null;
writeFileSync(join(directory, 'runtime.json'), JSON.stringify({ origin, adapterPort, postgresPort: databasePort, mode: 'writable-local-copy', baselineProducts: 832, sourceHashes, productionConnected: false, onlinePayments: razorpayTest.enabled, realPayments: false, razorpayMode: razorpayTest.enabled ? 'test' : 'disabled', otp: 'local-test', dataDirectory: directory }, null, 2));
console.log(`Writable local sandbox: ${origin}/admin · customer shop ${origin}/ · local OTP 000000 · ${razorpayTest.enabled ? 'Razorpay TEST MODE and local COD only' : 'COD simulation only'}`);
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; compiledProxy?.close(); app.kill(); paymentProxy?.kill(); await database.stop(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
app.once('error', error => { console.error(error); process.exitCode = 1; void stop(); });
app.once('exit', code => { process.exitCode = code || 0; void stop(); });
