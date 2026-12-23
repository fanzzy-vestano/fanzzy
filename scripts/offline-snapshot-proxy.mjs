import { createHmac, timingSafeEqual } from 'node:crypto';

const publicSettings = new Set(['announcement', 'hero_image', 'hero_slides', 'hero_slide_duration', 'store_logo', 'category_catalog', 'collections', 'product_variants', 'product_variant_type', 'product_sizes', 'product_size_stock', 'product_image_adjustments', 'product_hsn_codes', 'product_bill_names', 'delivery_charge', 'payment_methods', 'pickup_hubs', 'sales_promotions', 'promotional_offers']);
const controls = new Set(['select', 'order', 'limit', 'offset']);
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && timingSafeEqual(x, y); };
const message = 'Offline snapshot is read-only. No records, orders, payments or prices can be changed.';

function filterValue(value, expression) {
  if (expression.startsWith('not.')) return !filterValue(value, expression.slice(4));
  const dot = expression.indexOf('.');
  const operator = expression.slice(0, dot), expected = expression.slice(dot + 1);
  const scalar = value === null || value === undefined ? 'null' : String(value);
  if (operator === 'eq' || operator === 'is') return scalar === expected;
  if (operator === 'neq') return scalar !== expected;
  if (operator === 'in' && expected.startsWith('(') && expected.endsWith(')')) return expected.slice(1, -1).split(',').map(x => x.trim().replace(/^"|"$/g, '')).includes(scalar);
  if (operator === 'like' || operator === 'ilike') {
    const pattern = expected.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[*%]/g, '.*');
    return new RegExp(`^${pattern}$`, operator === 'ilike' ? 'i' : '').test(scalar);
  }
  throw new Error('Unsupported snapshot filter');
}

export function createOfflineSnapshotHandler({ snapshot, publicKey, serviceKey, adminSecret, origin }) {
  const localOrigin = new URL(origin);
  if (localOrigin.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(localOrigin.hostname) || !localOrigin.port || localOrigin.pathname !== '/') throw Error('Loopback snapshot origin required');
  if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.products) || !Array.isArray(snapshot.categories) || !Array.isArray(snapshot.settings) || !Array.isArray(snapshot.vendors)) throw Error('Invalid offline snapshot');
  // This private memory copy has no persistence or upstream network operation.
  const saved = structuredClone(snapshot);
  const data = { products: saved.products, categories: saved.categories, store_settings: saved.settings, vendors: saved.vendors };
  const adminCookie = headers => {
    const cookie = String(headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('fanzzy_admin_session='))?.slice('fanzzy_admin_session='.length);
    return same(cookie, `authenticated.${createHmac('sha256', adminSecret).update('authenticated').digest('base64url')}`);
  };
  const stats = { reads: 0, blockedWrites: 0 };
  const handler = async (request, response) => {
    const send = (status, body, extra = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra });
      response.end(request.method === 'HEAD' ? undefined : JSON.stringify(body));
    };
    if (request.headers.origin && request.headers.origin !== localOrigin.origin) return send(403, { error: 'Local origin required' });
    if (!['GET', 'HEAD'].includes(request.method)) { stats.blockedWrites++; return send(403, { error: message }); }
    if (!request.url.startsWith('/') || request.url.startsWith('//')) return send(403, { error: 'Local path required' });
    const url = new URL(request.url, origin);
    if (url.pathname === '/health') return send(200, { mode: 'offline-snapshot-read-only', capturedAt: saved.capturedAt, products: saved.products.length, ...stats });
    const service = same(request.headers.apikey, serviceKey) && same(request.headers.authorization, `Bearer ${serviceKey}`);
    if (!service && !same(request.headers.apikey, publicKey)) return send(401, { error: 'Local preview key required' });
    if (url.pathname === '/auth/v1/settings') return send(200, { external: { google: false } });
    const table = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/)?.[1];
    if (!table || !Object.hasOwn(data, table)) return send(404, { code: 'PGRST205', message: 'This table is not present in the saved offline snapshot.' });
    const admin = service || adminCookie(request.headers);
    let rows = data[table];
    if (!admin && table === 'store_settings') rows = rows.filter(row => publicSettings.has(row.key));
    if (!admin && table === 'products') rows = rows.filter(row => row.status !== 'Draft' && row.customer_visible !== false && (!row.vendor_id || (row.vendor_status === 'Approved' && row.public_vendor_visible === true)));
    if (!admin && table === 'vendors') rows = rows.filter(row => row.status === 'Active' && row.store_visibility === 'Visible');
    if (!admin && table === 'products') rows = rows.map(row => { const visible = { ...row }; delete visible.cost; return visible; });
    try {
      for (const [key, value] of url.searchParams) {
        if (controls.has(key)) continue;
        if (key === 'or') {
          if (!value.startsWith('(') || !value.endsWith(')')) throw Error('Invalid snapshot filter');
          const filters = value.slice(1, -1).split(',');
          rows = rows.filter(row => filters.some(filter => { const dot = filter.indexOf('.'); return filterValue(row[filter.slice(0, dot)], filter.slice(dot + 1)); }));
        } else rows = rows.filter(row => filterValue(row[key], value));
      }
      const order = url.searchParams.get('order');
      if (order) rows = [...rows].sort((a, b) => {
        for (const clause of order.split(',')) { const [key, direction] = clause.split('.'); const comparison = String(a[key] ?? '').localeCompare(String(b[key] ?? ''), undefined, { numeric: true }); if (comparison) return direction === 'desc' ? -comparison : comparison; }
        return 0;
      });
      const total = rows.length;
      const range = request.headers.range?.match(/^(\d+)-(\d+)$/);
      const offset = range ? Number(range[1]) : Number(url.searchParams.get('offset') || 0);
      const limit = range ? Number(range[2]) - offset + 1 : Number(url.searchParams.get('limit') || total);
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 0) throw Error('Invalid snapshot range');
      rows = rows.slice(offset, offset + limit);
      const select = url.searchParams.get('select') || '*';
      const relation = select.includes('vendors(');
      if (relation && table === 'products') rows = rows.map(row => ({ ...row, vendors: saved.vendors.find(vendor => vendor.id === row.vendor_id) || null }));
      if (!select.startsWith('*')) {
        const fields = select.split(',');
        if (fields.some(field => !/^[a-z_]+$/.test(field))) throw Error('Unsupported snapshot projection');
        const columns = new Set(data[table].flatMap(row => Object.keys(row)));
        const missing = data[table].length && fields.find(field => !columns.has(field));
        if (missing) return send(400, { code: '42703', message: `column ${missing} does not exist in this saved snapshot` });
        rows = rows.map(row => Object.fromEntries(fields.filter(field => field in row).map(field => [field, row[field]])));
      }
      stats.reads++;
      const headers = { 'content-range': `${rows.length ? `${offset}-${offset + rows.length - 1}` : '*'}/${total}` };
      if (String(request.headers.accept || '').includes('application/vnd.pgrst.object+json')) return rows.length === 1 ? send(200, rows[0], headers) : send(406, { code: 'PGRST116', message: 'Snapshot row was not found' });
      return send(200, rows, headers);
    } catch (error) { return send(400, { error: error.message }); }
  };
  return { handler, stats };
}
