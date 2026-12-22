// Fresh synthetic data only. Never reads any .env file or an existing database.
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { buildSanitizedLocalTestEnv, validateLocalTestEnv, buildVinextDevArgs } from './dev-test.mjs';
import { startLocalDatabase } from './local-database.mjs';

const secret = () => randomBytes(32).toString('base64');
const origin = 'http://127.0.0.1:3035';
const directory = `.local-application-audit-${Date.now()}`;
if (existsSync(resolve(directory))) throw new Error('Audit directory already exists; refusing to reuse a database.');
const env = buildSanitizedLocalTestEnv({
  NEXT_PUBLIC_SUPABASE_URL: `${origin}/local-db`,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-audit-public',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-audit-service',
  RAZORPAY_KEY_ID: 'rzp_test_isolated_audit', RAZORPAY_KEY_SECRET: secret(),
  ADMIN_LOGIN_EMAIL: 'audit-admin@fanzzy.test', ADMIN_LOGIN_PASSWORD: 'FanzzyAuditOnly2026!',
  ADMIN_AUTH_SECRET: secret(), CUSTOMER_AUTH_SECRET: secret(), VENDOR_AUTH_SECRET: secret(),
  VENDOR_DATA_ENCRYPTION_KEY: secret(), LOCAL_TEST_OTP_CODE: '123456', DELHIVERY_MODE: 'mock',
  FANZZY_DATA_MODE: 'test-fixtures', NEXT_PUBLIC_FANZZY_DATA_MODE: 'test-fixtures',
  FANZZY_BROWSER_QA: '1', FANZZY_LOCAL_AUDIT: '1',
  FANZZY_LOCAL_DATABASE_DIRECTORY: directory,
  FANZZY_LOCAL_POSTGRES_PORT: '56446', FANZZY_LOCAL_DATABASE_PORT: '54346',
});
// Sanitization normalizes localhost; explicitly bind both sides to this origin.
env.NEXT_PUBLIC_SUPABASE_URL = env.SUPABASE_URL = `${origin}/local-db`;
env.FANZZY_LOCAL_APP_ORIGIN = origin;
env.NODE_OPTIONS = `--require "${resolve('scripts/live-readonly-network.cjs').replaceAll('\\', '/')}"`;
const errors = validateLocalTestEnv(env);
if (errors.length) throw new Error(errors.join('\n'));
// Install the network guard in the parent too, before starting the local adapter.
await import('./live-readonly-network.cjs');
console.log(`Creating new synthetic audit database only in ${resolve(directory)} (previously absent).`);
const database = await startLocalDatabase(env);
mkdirSync('work/application-audit', { recursive: true });
writeFileSync('work/application-audit/runtime.json', JSON.stringify({ origin, directory, postgresPort: 56446, apiPort: 54346, mode: 'synthetic-only' }, null, 2));
const isolatedEnvDir = mkdtempSync(join(tmpdir(), 'fanzzy-isolated-audit-'));
const app = spawn(process.execPath, buildVinextDevArgs(['--hostname', '127.0.0.1', '--port', '3035', '--strictPort'], isolatedEnvDir), { env, stdio: 'inherit', windowsHide: true });
console.log(`Synthetic audit preview: ${origin}; existing databases are untouched.`);
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  app.kill();
  await database.stop();
  process.exit(code);
}
app.on('error', error => { console.error(error.message); void stop(1); });
app.on('exit', code => { void stop(code ?? 1); });
process.on('SIGINT', () => { void stop(0); });
process.on('SIGTERM', () => { void stop(0); });
