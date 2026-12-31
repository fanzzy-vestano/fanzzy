// Explicit local-only smoke check for private COD payout storage.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { startLocalDatabase } from './local-database.mjs';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

const postgresPort = await freePort();
const apiPort = await freePort();
const publicKey = randomBytes(32).toString('base64url');
const serviceKey = randomBytes(32).toString('base64url');
const env = {
  FANZZY_ENV: 'local-test', FANZZY_DATA_MODE: 'test-fixtures', NEXT_PUBLIC_FANZZY_ENV: 'local-test',
  FANZZY_LOCAL_DATABASE_DIRECTORY: '.local-return-payout-qa',
  FANZZY_LOCAL_POSTGRES_PORT: String(postgresPort), FANZZY_LOCAL_DATABASE_PORT: String(apiPort),
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3049/local-db',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  ADMIN_AUTH_SECRET: randomBytes(32).toString('base64url'), CUSTOMER_AUTH_SECRET: randomBytes(32).toString('base64url'),
  ADMIN_LOGIN_EMAIL: 'local-qa@fanzzy.test', ADMIN_LOGIN_PASSWORD: 'local-qa-only',
  DELHIVERY_MODE: 'mock', LOCAL_TEST_OTP_CODE: '000000',
};
const database = await startLocalDatabase(env);
try {
  const url = `http://127.0.0.1:${apiPort}/rest/v1/return_payout_details?select=request_id`;
  const denied = await fetch(url, { headers: { apikey: publicKey }, signal: AbortSignal.timeout(10000) });
  assert.equal(denied.status, 403);
  const allowed = await fetch(url, { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` }, signal: AbortSignal.timeout(10000) });
  assert.equal(allowed.status, 200);
  assert.ok(Array.isArray(await allowed.json()));
  console.log('Private payout table: available to local service, denied to public key.');
} finally {
  await database.stop();
}
