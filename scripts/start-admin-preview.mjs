import { mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { loadSanitizedEnv, configureLocalPreviewUrls, buildVinextDevArgs } from './dev-test.mjs';
import { startLocalDatabase } from './local-database.mjs';

const { env, errors } = loadSanitizedEnv(resolve('.env.local.test'));
if (!env || errors.length) throw new Error(errors.join('\n'));
// These credentials apply only to this loopback preview and its local cookie.
env.ADMIN_LOGIN_EMAIL = 'local-admin@fanzzy.test';
env.ADMIN_LOGIN_PASSWORD = 'FanzzyLocal3010!';
env.FANZZY_DATA_MODE = env.NEXT_PUBLIC_FANZZY_DATA_MODE = 'test-fixtures';
// Keep the admin preview on the persistent local-test database so purchase
// orders created in an earlier local session remain visible after a restart.
env.FANZZY_LOCAL_DATABASE_DIRECTORY = '.local-test';
env.FANZZY_LOCAL_POSTGRES_PORT = '56399';
env.FANZZY_LOCAL_DATABASE_PORT = '54341';
configureLocalPreviewUrls(env, '3010', false);
const database = await startLocalDatabase(env);
const isolatedEnv = mkdtempSync(join(tmpdir(), 'fanzzy-admin-preview-'));
const app = spawn(process.execPath, buildVinextDevArgs(['--hostname', '127.0.0.1', '--port', '3010', '--strictPort'], isolatedEnv), { env, stdio: 'inherit', windowsHide: true });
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
