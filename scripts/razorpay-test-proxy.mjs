import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import policy from './razorpay-test-policy.cjs';

export function createRazorpayTestHandler(env, fetcher = globalThis.fetch) {
  const configuration = policy.testProxyConfiguration(env);
  const send = (response, status, body) => {
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    response.end(JSON.stringify(body));
  };
  return async (request, response) => {
    try {
      const url = new URL(request.url, configuration.origin);
      if (url.origin !== configuration.origin || request.headers.host !== new URL(configuration.origin).host
        || (request.headers.origin && request.headers.origin !== configuration.appOrigin)) return send(response, 403, { error: 'Local test proxy access denied.' });
      if (request.method === 'GET' && url.pathname === '/__test-health') return send(response, 200, { mode: 'razorpay-test', realPayments: false });
      const path = policy.testApiPath(url.pathname + url.search, request.method);
      const payout = path.startsWith('/v1/payouts');
      const expectedAuthorization = payout ? configuration.payoutAuthorization : configuration.authorization;
      if (!expectedAuthorization) return send(response, 403, { error: 'RazorpayX Test Mode is not configured.' });
      const expected = Buffer.from(expectedAuthorization), received = Buffer.from(request.headers.authorization || '');
      if (received.length !== expected.length || !timingSafeEqual(expected, received)) return send(response, 401, { error: 'Test credential required.' });
      let body;
      if (request.method === 'POST') {
        const chunks = []; let size = 0;
        for await (const chunk of request) { size += Buffer.byteLength(chunk); if (size > 16384) return send(response, 413, { error: 'Test request is too large.' }); chunks.push(Buffer.from(chunk)); }
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const orderIdValid = /^#FZ-[A-Z0-9-]{6,36}$/i.test(payload.notes?.fanzzy_order_id || '');
        if (path === '/v1/payouts') {
          const account = payload.account_number === configuration.payoutAccount;
          const destination = payload.fund_account || {};
          const contact = destination.contact || {};
          const validVpa = payload.mode === 'UPI' && destination.account_type === 'vpa'
            && /^[a-z0-9._-]{2,100}@[a-z0-9.-]{2,64}$/.test(destination.vpa?.address || '');
          const validBank = payload.mode === 'IMPS' && destination.account_type === 'bank_account'
            && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(destination.bank_account?.ifsc || '')
            && /^\d{6,24}$/.test(destination.bank_account?.account_number || '');
          if (!account || !Number.isSafeInteger(payload.amount) || payload.amount < 100 || payload.amount > 10000000
            || payload.currency !== 'INR' || payload.purpose !== 'refund' || payload.queue_if_low_balance !== false
            || !/^FZRET[a-f0-9]{24}$/.test(payload.reference_id || '')
            || !/^fz-ret-[a-f0-9]{24}$/.test(request.headers['x-payout-idempotency'] || '')
            || !/^\d{10}$/.test(contact.contact || '') || contact.type !== 'customer'
            || (!validVpa && !validBank)
            || Object.keys(payload).some(key => !['account_number', 'amount', 'currency', 'mode', 'purpose', 'fund_account', 'queue_if_low_balance', 'reference_id', 'narration'].includes(key)))
            return send(response, 400, { error: 'Invalid local RazorpayX test payout request.' });
        } else if (path === '/v1/orders') {
          if (!Number.isSafeInteger(payload.amount) || payload.amount < 100 || payload.amount > 10000000 || payload.currency !== 'INR'
            || typeof payload.receipt !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(payload.receipt)
            || !orderIdValid || Object.keys(payload).some(key => !['amount', 'currency', 'receipt', 'notes'].includes(key))
            || Object.keys(payload.notes || {}).some(key => !['fanzzy_order_id', 'fanzzy_attempt'].includes(key))) return send(response, 400, { error: 'Invalid local test order request.' });
        } else {
          const cancellationRefund = /^fanzzy-cancel-[a-f0-9]{20}$/.test(payload.receipt || '');
          const returnRefund = /^fanzzy-return-[a-f0-9]{20}$/.test(payload.receipt || '');
          const recordKey = cancellationRefund ? 'fanzzy_cancellation_id' : returnRefund ? 'fanzzy_refund_request_id' : null;
          if (!Number.isSafeInteger(payload.amount) || payload.amount < 100 || payload.amount > 10000000
            || !recordKey || !orderIdValid
            || typeof payload.notes?.[recordKey] !== 'string' || !/^[A-Za-z0-9_#-]{1,120}$/.test(payload.notes[recordKey])
            || Object.keys(payload).some(key => !['amount', 'receipt', 'notes'].includes(key))
            || Object.keys(payload.notes || {}).some(key => !['fanzzy_order_id', recordKey].includes(key))
            || request.headers['x-refund-idempotency'] !== payload.receipt) return send(response, 400, { error: 'Invalid local test refund request.' });
        }
        body = JSON.stringify(payload);
      }
      const upstream = await fetcher('https://api.razorpay.com' + path, {
        method: request.method, headers: { authorization: expectedAuthorization, ...(body ? { 'content-type': 'application/json' } : {}),
          ...(path === '/v1/payouts' && request.method === 'POST' ? { 'x-payout-idempotency': request.headers['x-payout-idempotency'] } : {}),
          ...(request.method === 'POST' && path !== '/v1/orders' && path !== '/v1/payouts' ? { 'x-refund-idempotency': request.headers['x-refund-idempotency'] } : {}) },
        body, redirect: 'error', signal: AbortSignal.timeout(20000),
      });
      const result = await upstream.json();
      send(response, upstream.status, result);
    } catch {
      send(response, 502, { error: 'The Razorpay Test Mode request was blocked or could not complete.' });
    }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configuration = policy.testProxyConfiguration(process.env);
  const server = createServer(createRazorpayTestHandler(process.env));
  server.listen(configuration.port, '127.0.0.1', () => {
    console.log('Razorpay Test Mode proxy ready on loopback; Live Mode credentials are blocked.');
    process.send?.({ ready: true });
  });
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
  process.on('SIGINT', () => server.close(() => process.exit(0)));
}
