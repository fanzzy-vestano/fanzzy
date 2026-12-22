import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { validCounterSession, isCounterApi } from '../lib/pos-counter-session.ts';

const bundle = buildSync({ entryPoints: [fileURLToPath(new URL('../worker/site-api.ts', import.meta.url))], platform: 'node', format: 'cjs', bundle: true, write: false });
const mod = { exports: {} };
new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const worker = mod.exports.default;
const env = {
  POS_ACCESS_PASSWORD: 'fixture-counter-key', ADMIN_AUTH_SECRET: 'fixture-signing-key',
  POS_LOGIN_LIMIT: { limit: async () => ({ success: true }) },
};
const login = (password, config = env) => worker.fetch(new Request('https://fixture.invalid/pos-auth', {
  method: 'POST', body: JSON.stringify({ password }), headers: { origin: 'https://fanzzy.in' },
}), config);

test('counter key opens a scoped session and rejects incorrect, unconfigured and throttled logins', async () => {
  assert.equal((await login('wrong')).status, 401);
  assert.equal((await login('fixture-counter-key', { ...env, POS_ACCESS_PASSWORD: '' })).status, 503);
  assert.equal((await login('fixture-counter-key', { ...env, POS_LOGIN_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
  const response = await login('fixture-counter-key');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://fanzzy.in');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  const { token, authenticated } = await response.json();
  assert.equal(authenticated, true);
  assert.equal(validCounterSession(token, env.ADMIN_AUTH_SECRET), true);
  assert.equal(validCounterSession(token, 'other'), false);
  const adminResponse = await worker.fetch(new Request('https://fixture.invalid/admin/orders', { headers: { authorization: 'Bearer ' + token } }), env);
  assert.equal(adminResponse.status, 401);
  assert.equal(isCounterApi('/admin/pos-sales', 'POST'), true);
  assert.equal(isCounterApi('/admin/pos-sales', 'GET'), false);
});
