import { createHmac, timingSafeEqual } from 'node:crypto';

const tables = new Set(['products', 'categories', 'store_settings', 'vendors', 'purchase_orders', 'purchase_order_items', 'purchase_order_entries', 'purchase_order_history', 'purchase_order_receipts', 'purchase_order_receipt_items', 'vendor_orders', 'vendor_order_items', 'vendor_commission_rules', 'vendor_payouts', 'vendor_payout_items']);
const readMethods = new Set(['GET', 'HEAD']);
const message = 'Local live-data preview is read-only. Changes, checkout, payments and notifications are disabled.';

function adminCookie(cookie, secret) {
  const value = String(cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('fanzzy_admin_session='))?.slice('fanzzy_admin_session='.length);
  if (!value || !secret) return false;
  const expected = Buffer.from(`authenticated.${createHmac('sha256', secret).update('authenticated').digest('base64url')}`);
  const received = Buffer.from(value);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function createLiveReadOnlyHandler({ baseUrl, serviceKey, publicKey, localServiceKey, localPublicKey, adminSecret, origin, upstreamFetch = globalThis.fetch }) {
  if (new URL(baseUrl).origin !== 'https://pdrcrkxeyqxqgpwfxqpu.supabase.co') throw new Error('Unexpected live database origin.');
  const stats = { forwardedReads: 0, blockedWrites: 0 };
  const handler = async (req, res) => {
    const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
    const send = (status, value) => { res.writeHead(status, headers); res.end(JSON.stringify(value)); };
    try {
      if (req.headers.origin && req.headers.origin !== origin) return send(403, { error: 'Local origin required.' });
      if (!readMethods.has(req.method)) { stats.blockedWrites++; return send(403, { error: message }); }
      if (!req.url.startsWith('/') || req.url.startsWith('//')) return send(403, { error: 'Local path required.' });
      const url = new URL(req.url, origin);
      if (url.pathname === '/health') return send(200, { mode: 'live-read-only', ...stats });
      const server = req.headers.apikey === localServiceKey && req.headers.authorization === `Bearer ${localServiceKey}`;
      if (!server && req.headers.apikey !== localPublicKey) return send(401, { error: 'Local preview key required.' });
      if (url.pathname === '/auth/v1/settings') return send(200, { external: { google: false } });
      const table = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/)?.[1];
      if (!table || !tables.has(table)) return send(403, { error: 'This endpoint is unavailable in read-only preview.' });
      const privileged = server || adminCookie(req.headers.cookie, adminSecret);
      const key = privileged ? serviceKey : publicKey;
      const upstream = new URL(url.pathname + url.search, baseUrl);
      const response = await upstreamFetch(upstream, {
        method: req.method, redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { apikey: key, authorization: `Bearer ${key}`, accept: req.headers.accept || 'application/json', ...(req.headers.range ? { range: req.headers.range } : {}) },
      });
      stats.forwardedReads++;
      const outputHeaders = { ...headers, 'content-type': response.headers.get('content-type') || 'application/json' };
      if (response.headers.has('content-range')) outputHeaders['content-range'] = response.headers.get('content-range');
      res.writeHead(response.status, outputHeaders);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      send(502, { error: 'Live read unavailable. No changes were sent.' });
    }
  };
  return { handler, stats };
}

export function readOnlyLocalRequest(method, pathname) {
  // This endpoint verifies local credentials and issues a local-only cookie.
  if (pathname === '/api/admin-auth' && ['GET', 'POST', 'DELETE'].includes(method)) return true;
  if (pathname === '/api/pos-auth' && method === 'POST') return true;
  if (!readMethods.has(method)) return false;
  // Disable even GET payment/notification endpoints. Database requests have a
  // separate GET-only boundary before reaching the live REST API.
  if (!pathname.startsWith('/api/')) return true;
  return ['/api/catalog/public', '/api/admin/orders', '/api/admin/pos-refunds', '/api/admin/vendors', '/api/admin/vendor-commissions', '/api/admin/vendor-payouts', '/api/admin/vendor-reports', '/api/admin/purchase-orders'].includes(pathname)
    || /^\/api\/admin\/vendors\/[^/]+\/(?:products|orders)$/.test(pathname)
    || /^\/api\/admin\/purchase-orders\/[a-f0-9-]{36}$/i.test(pathname);
}

export function localReadOnlyPlugin() {
  return {
    name: 'fanzzy-local-live-read-only', enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Content-Security-Policy', "connect-src 'self' ws://localhost:* ws://127.0.0.1:*; form-action 'self'; frame-src 'self'; object-src 'none'");
        res.setHeader('Cache-Control', 'no-store');
        const pathname = new URL(req.url || '/', 'http://localhost').pathname;
        if (!readOnlyLocalRequest(req.method || 'GET', pathname)) {
          res.writeHead(403, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: message }));
          return;
        }
        next();
      });
    },
  };
}
