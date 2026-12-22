import { readFileSync, mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { parseEnvFile, loadSanitizedEnv, buildVinextDevArgs, configureLocalPreviewUrls } from './dev-test.mjs';
import { createLiveReadOnlyHandler } from './live-readonly-proxy.mjs';

const live = parseEnvFile(readFileSync(resolve('.env.local'), 'utf8')).env;
const { env, errors } = loadSanitizedEnv(resolve('.env.local.test'));
if (!env || errors.length) throw new Error(errors.join('\n'));
if (!live.NEXT_PUBLIC_SUPABASE_URL || !live.SUPABASE_SERVICE_ROLE_KEY || !live.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) throw new Error('Live read credentials are unavailable.');
const port = '3020';
env.FANZZY_DATA_MODE = env.NEXT_PUBLIC_FANZZY_DATA_MODE = 'live-read-only';
env.FANZZY_LOCAL_LIVE_READ_ONLY = '1';
env.FANZZY_LOCAL_DATABASE_PORT = '54345';
env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = `local-readonly-${randomBytes(12).toString('hex')}`;
env.SUPABASE_PUBLISHABLE_KEY = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
env.SUPABASE_SERVICE_ROLE_KEY = randomBytes(32).toString('hex');
env.ADMIN_AUTH_SECRET = randomBytes(32).toString('hex');
env.ADMIN_LOGIN_EMAIL = 'local-admin@fanzzy.test';
env.ADMIN_LOGIN_PASSWORD = 'FanzzyLocal3020!';
env.POS_ACCESS_PASSWORD = 'view-only';
env.RAZORPAY_KEY_ID = 'rzp_test_readonly_disabled';
env.RAZORPAY_KEY_SECRET = 'readonly-disabled';
env.NODE_OPTIONS = `--require "${resolve('scripts/live-readonly-network.cjs').replaceAll('\\', '/')}"`;
configureLocalPreviewUrls(env, port, true);
env.FANZZY_LOCAL_APP_ORIGIN = `http://127.0.0.1:${port}`;
env.NEXT_PUBLIC_SUPABASE_URL = env.SUPABASE_URL = `${env.FANZZY_LOCAL_APP_ORIGIN}/local-db`;
const { handler } = createLiveReadOnlyHandler({
  baseUrl: live.NEXT_PUBLIC_SUPABASE_URL, serviceKey: live.SUPABASE_SERVICE_ROLE_KEY,
  publicKey: live.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  localServiceKey: env.SUPABASE_SERVICE_ROLE_KEY, localPublicKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  adminSecret: env.ADMIN_AUTH_SECRET, origin: env.FANZZY_LOCAL_APP_ORIGIN,
});
const proxy = createServer(handler);
await new Promise((ok, reject) => { proxy.once('error', reject); proxy.listen(54345, '127.0.0.1', ok); });
const isolatedEnv = mkdtempSync(join(tmpdir(), 'fanzzy-live-readonly-env-'));
const app = spawn(process.execPath, buildVinextDevArgs(['--port', port, '--strictPort', '--hostname', '127.0.0.1'], isolatedEnv), { env, stdio: 'inherit', windowsHide: true });
console.log(`Local LIVE READ-ONLY preview: ${env.FANZZY_LOCAL_APP_ORIGIN} · no local database or fixture seeding · production GET reads only`);
const stop = () => { app.kill(); proxy.close(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
app.on('error', () => { stop(); process.exitCode = 1; });
app.on('exit', code => { proxy.close(); process.exitCode = code || 0; });
