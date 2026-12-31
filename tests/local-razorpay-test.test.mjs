import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import policy from '../scripts/razorpay-test-policy.cjs';
import { createRazorpayTestHandler } from '../scripts/razorpay-test-proxy.mjs';
import { localRazorpayTestConfig } from '../scripts/local-razorpay-test-config.mjs';
import { auditContentSecurityPolicy } from '../scripts/isolated-audit-plugin.mjs';

const env = { FANZZY_ENV: 'local-test', FANZZY_LOCAL_WRITABLE_SANDBOX: '1', FANZZY_LOCAL_RAZORPAY_TEST: '1', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3038/local-db', FANZZY_LOCAL_APP_ORIGIN: 'http://127.0.0.1:3038', FANZZY_RAZORPAY_TEST_PROXY_URL: 'http://127.0.0.1:54350', RAZORPAY_KEY_ID: 'rzp_test_fixture123', RAZORPAY_KEY_SECRET: 'fixture-secret-only-2026' };
const configuration = policy.testProxyConfiguration(env);

test('test proxy configuration rejects Live Mode, production data, external proxies and implicit opt-in', () => {
  assert.equal(configuration.origin, 'http://127.0.0.1:54350');
  for (const patch of [{ FANZZY_ENV: 'production' }, { FANZZY_LOCAL_WRITABLE_SANDBOX: '' }, { FANZZY_LOCAL_RAZORPAY_TEST: '' }, { RAZORPAY_KEY_ID: 'rzp_live_fixture123' }, { RAZORPAY_KEY_SECRET: '' }, { NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co' }, { FANZZY_RAZORPAY_TEST_PROXY_URL: 'https://api.razorpay.com' }]) {
    assert.throws(() => policy.testProxyConfiguration({ ...env, ...patch }));
  }
});

test('provider fetches use a loopback proxy and exactly the configured test authorization', () => {
  const result = policy.proxyRequest('https://api.razorpay.com/v1/orders/order_Fixture123/payments', { headers: { authorization: configuration.authorization } }, env);
  assert.equal(result.url, 'http://127.0.0.1:54350/v1/orders/order_Fixture123/payments');
  assert.equal(result.init.redirect, 'error');
  assert.equal(policy.proxyRequest('https://api.razorpay.com/v1/balance', { headers: { authorization: configuration.authorization } }, env).url, 'http://127.0.0.1:54350/v1/balance');
  assert.equal(policy.proxyRequest('https://api.razorpay.com/v1/payments/pay_Fixture123/refund', { method: 'POST', headers: { authorization: configuration.authorization } }, env).url, 'http://127.0.0.1:54350/v1/payments/pay_Fixture123/refund');
  assert.equal(policy.proxyRequest('https://api.razorpay.com/v1/payments/pay_Fixture123/refunds/rfnd_Fixture123', { headers: { authorization: configuration.authorization } }, env).url, 'http://127.0.0.1:54350/v1/payments/pay_Fixture123/refunds/rfnd_Fixture123');
  for (const [url, init] of [
    ['https://api.razorpay.com/v1/orders', {}],
    ['https://api.razorpay.com/v1/orders', { headers: { authorization: 'Basic wrong-key' } }],
    ['https://api.razorpay.com/v1/payments/pay_Fixture123/capture', { method: 'POST', headers: { authorization: configuration.authorization } }],
    ['https://api.razorpay.com/v1/payments/pay_Fixture123/capture', { method: 'GET', headers: { authorization: configuration.authorization } }],
    ['https://api.razorpay.com/v1/payments/pay_Fixture123/refunds/rfnd_Fixture123', { method: 'POST', headers: { authorization: configuration.authorization } }],
    ['https://api.razorpay.com/v1/payments/pay_Fixture123/refunds/rfnd_Fixture123/other', { headers: { authorization: configuration.authorization } }],
    ['https://example.invalid/v1/orders', { headers: { authorization: configuration.authorization } }],
    ['https://api.razorpay.com/v1/orders?callback_url=https://example.invalid', { headers: { authorization: configuration.authorization } }],
  ]) assert.throws(() => policy.proxyRequest(url, init, env));
});

test('test proxy forwards the exact refund status lookup without creating a refund', async () => {
  const calls = [];
  const handler = createRazorpayTestHandler(env, async (url, init) => {
    calls.push({ url, init });
    return Response.json({ id: 'rfnd_Fixture123', payment_id: 'pay_Fixture123', amount: 100, currency: 'INR', status: 'processed' });
  });
  const path = '/v1/payments/pay_Fixture123/refunds/rfnd_Fixture123';
  const response = await invoke(handler, { path });
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'processed');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.razorpay.com' + path);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal((await invoke(handler, { path, headers: { authorization: '' } })).status, 401);
  assert.equal(calls.length, 1);
});

async function invoke(handler, { path = '/v1/orders', method = 'GET', headers = {}, body } = {}) {
  const request = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
  Object.assign(request, { url: path, method, headers: { host: '127.0.0.1:54350', authorization: configuration.authorization, ...headers } });
  const result = {};
  await handler(request, { writeHead(status, responseHeaders) { result.status = status; result.headers = responseHeaders; }, end(value) { result.body = JSON.parse(value); } });
  return result;
}

test('test proxy forwards a valid local order to the fixed provider with no customer data or caller-selected destination', async () => {
  const calls = [];
  const handler = createRazorpayTestHandler(env, async (url, init) => { calls.push({ url, init }); return Response.json({ id: 'order_Fixture123' }); });
  const order = { amount: 100, currency: 'INR', receipt: 'local_fixture_receipt', notes: { fanzzy_order_id: '#FZ-LOCALTEST123', fanzzy_attempt: 'fixture-attempt' } };
  const response = await invoke(handler, { method: 'POST', body: order });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.razorpay.com/v1/orders');
  assert.equal(calls[0].init.headers.authorization, configuration.authorization);
  assert.equal(calls[0].init.redirect, 'error');
  assert.deepEqual(JSON.parse(calls[0].init.body), order);
});

test('test proxy forwards only a bounded cancellation refund with a matching idempotency key', async () => {
  const calls = [];
  const handler = createRazorpayTestHandler(env, async (url, init) => { calls.push({ url, init }); return Response.json({ id: 'rfnd_Fixture123' }); });
  const receipt = `fanzzy-cancel-${'a'.repeat(20)}`;
  const refund = { amount: 100, receipt, notes: { fanzzy_order_id: '#FZ-LOCALTEST123', fanzzy_cancellation_id: 'legacy' } };
  const response = await invoke(handler, { path: '/v1/payments/pay_Fixture123/refund', method: 'POST', headers: { 'x-refund-idempotency': receipt }, body: refund });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.razorpay.com/v1/payments/pay_Fixture123/refund');
  assert.equal(calls[0].init.headers['x-refund-idempotency'], receipt);
  assert.deepEqual(JSON.parse(calls[0].init.body), refund);
  for (const invalid of [
    { headers: {}, body: refund },
    { headers: { 'x-refund-idempotency': receipt }, body: { ...refund, amount: 99 } },
    { headers: { 'x-refund-idempotency': receipt }, body: { ...refund, notes: { ...refund.notes, external_url: 'https://example.invalid' } } },
  ]) assert.equal((await invoke(handler, { path: '/v1/payments/pay_Fixture123/refund', method: 'POST', ...invalid })).status, 400);
  assert.equal(calls.length, 1);
});

test('test proxy forwards a return refund and rejects unbound return details', async () => {
  const calls = [];
  const handler = createRazorpayTestHandler(env, async (url, init) => { calls.push({ url, init }); return Response.json({ id: 'rfnd_ReturnFixture' }); });
  const receipt = `fanzzy-return-${'b'.repeat(20)}`;
  const refund = { amount: 100, receipt, notes: { fanzzy_order_id: '#FZ-LOCALTEST123', fanzzy_refund_request_id: '#RF-LOCALTEST123' } };
  const path = '/v1/payments/pay_Fixture123/refund';
  const headers = { 'x-refund-idempotency': receipt };
  const response = await invoke(handler, { path, method: 'POST', headers, body: refund });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.razorpay.com' + path);
  assert.equal(calls[0].init.headers['x-refund-idempotency'], receipt);
  assert.deepEqual(JSON.parse(calls[0].init.body), refund);
  for (const invalid of [
    { headers: {}, body: refund },
    { headers, body: { ...refund, notes: { ...refund.notes, fanzzy_refund_request_id: '' } } },
    { headers, body: { ...refund, notes: { ...refund.notes, fanzzy_cancellation_id: 'other' } } },
  ]) assert.equal((await invoke(handler, { path, method: 'POST', ...invalid })).status, 400);
  assert.equal(calls.length, 1);
});

test('RazorpayX test proxy forwards only authenticated, bounded COD payouts', async () => {
  const payoutEnv = { ...env, RAZORPAYX_KEY_ID: 'rzp_test_payoutfixture123',
    RAZORPAYX_KEY_SECRET: 'fixture-payout-secret-only', RAZORPAYX_ACCOUNT_NUMBER: '7878780080316316' };
  const payoutConfig = policy.testProxyConfiguration(payoutEnv);
  const calls = [];
  const handler = createRazorpayTestHandler(payoutEnv, async (url, init) => {
    calls.push({ url, init });
    return Response.json({ id: 'pout_Fixture123', status: 'processing' });
  });
  const reference = `FZRET${'a'.repeat(24)}`;
  const idempotency = `fz-ret-${'a'.repeat(24)}`;
  const payout = { account_number: payoutEnv.RAZORPAYX_ACCOUNT_NUMBER, amount: 100,
    currency: 'INR', mode: 'UPI', purpose: 'refund', queue_if_low_balance: false,
    reference_id: reference, narration: 'Fanzzy Return Refund',
    fund_account: { account_type: 'vpa', vpa: { address: 'fixture@bank' },
      contact: { name: 'Fixture Customer', contact: '9000000001', type: 'customer', reference_id: reference } } };
  const validHeaders = { authorization: payoutConfig.payoutAuthorization, 'x-payout-idempotency': idempotency };
  const sent = await invoke(handler, { path: '/v1/payouts', method: 'POST', headers: validHeaders, body: payout });
  assert.equal(sent.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.razorpay.com/v1/payouts');
  assert.equal(calls[0].init.headers['x-payout-idempotency'], idempotency);
  for (const invalid of [
    { headers: { ...validHeaders, authorization: configuration.authorization }, body: payout },
    { headers: validHeaders, body: { ...payout, amount: 0 } },
    { headers: validHeaders, body: { ...payout, account_number: '0000000000' } },
    { headers: validHeaders, body: { ...payout, fund_account: { ...payout.fund_account, vpa: { address: 'bad' } } } },
  ]) assert.ok((await invoke(handler, { path: '/v1/payouts', method: 'POST', ...invalid })).status >= 400);
  assert.equal(calls.length, 1);
  const status = await invoke(handler, { path: '/v1/payouts/pout_Fixture123', headers: validHeaders });
  assert.equal(status.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://api.razorpay.com/v1/payouts/pout_Fixture123');
});

test('proxy rejects unauthenticated, cross-origin, refund and invalid order requests before any provider call', async () => {
  let calls = 0;
  const handler = createRazorpayTestHandler(env, async () => { calls++; throw Error('Provider must not be called'); });
  for (const request of [
    { headers: { authorization: '' } },
    { headers: { origin: 'https://example.invalid' } },
    { path: '/v1/payments/pay_Fixture123/refund', method: 'POST', body: {} },
    { path: 'https://example.invalid/v1/orders' },
    { method: 'POST', body: { amount: 0, currency: 'INR' } },
    { method: 'POST', body: { amount: 100, currency: 'INR', receipt: 'fixture', notes: { fanzzy_order_id: '#FZ-LOCALTEST123', address: 'private address' } } },
  ]) assert.ok((await invoke(handler, request)).status >= 400);
  assert.equal(calls, 0);
  const health = await invoke(handler, { path: '/__test-health', headers: { authorization: '' } });
  assert.deepEqual(health.body, { mode: 'razorpay-test', realPayments: false });
});

test('local test credential loader is opt-in, rejects live keys and returns only the provider pair', () => {
  let reads = 0;
  assert.deepEqual(localRazorpayTestConfig('/fixture', () => { reads++; return '{"enabled":false}'; }), { enabled: false });
  assert.equal(reads, 1);
  const source = `RAZORPAY_KEY_ID=${env.RAZORPAY_KEY_ID}\nRAZORPAY_KEY_SECRET=${env.RAZORPAY_KEY_SECRET}\nSUPABASE_URL=https://production.invalid\n`;
  const reader = path => path.endsWith('razorpay-test.json') ? '{"enabled":true}' : source;
  assert.deepEqual(localRazorpayTestConfig('/fixture', reader), { enabled: true, keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET });
  assert.throws(() => localRazorpayTestConfig('/fixture', path => path.endsWith('razorpay-test.json') ? '{"enabled":true}' : source.replace('rzp_test_', 'rzp_live_')), /Live Mode/);
});

test('CSP permits the checkout SDK only for a validated test sandbox and keeps production services blocked', () => {
  const ordinary = auditContentSecurityPolicy(env.FANZZY_LOCAL_APP_ORIGIN);
  assert.doesNotMatch(ordinary, /razorpay\.com/);
  const csp = auditContentSecurityPolicy(env.FANZZY_LOCAL_APP_ORIGIN, env);
  assert.match(csp, /script-src[^;]+https:\/\/checkout\.razorpay\.com/);
  assert.match(csp, /frame-src[^;]+https:\/\/api\.razorpay\.com/);
  assert.doesNotMatch(csp, /supabase\.co|workers\.dev|track\.delhivery|\*/);
  assert.throws(() => auditContentSecurityPolicy(env.FANZZY_LOCAL_APP_ORIGIN, { ...env, RAZORPAY_KEY_ID: 'rzp_live_fixture123' }));
});

test('test preload rewrites provider fetches without permitting external application sockets or production fetches', () => {
  const preload = fileURLToPath(new URL('../scripts/local-razorpay-test-network.cjs', import.meta.url));
  const program = `
    const assert=require('node:assert/strict');
    let destination;
    global.fetch=async(url)=>{destination=url;return new Response('{}');};
    require(${JSON.stringify(preload)});
    const auth='Basic '+Buffer.from(process.env.RAZORPAY_KEY_ID+':'+process.env.RAZORPAY_KEY_SECRET).toString('base64');
    fetch('https://api.razorpay.com/v1/orders?count=1',{headers:{authorization:auth}});
    assert.equal(destination,'http://127.0.0.1:54350/v1/orders?count=1');
    assert.throws(()=>fetch('https://example.supabase.co/rest/v1/products'),/External network disabled/);
    assert.throws(()=>require('node:https').get('https://api.razorpay.com/v1/orders'),/External network disabled/);
    assert.throws(()=>require('node:net').connect({host:'api.razorpay.com',port:443}),/External sockets disabled/);
  `;
  const result = spawnSync(process.execPath, ['-e', program], { env: { ...process.env, ...env, NODE_OPTIONS: '' }, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
});
