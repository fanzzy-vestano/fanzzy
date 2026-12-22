// Server-side local preview adapter. No transaction RPCs or write methods.
export async function readOnlyPurchaseOrders(baseUrl, key, action, id, filters = {}, fetcher = globalThis.fetch) {
  const base = new URL(baseUrl);
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(base.hostname) || !base.port || base.pathname !== '/local-db' || base.username || base.password || base.search || base.hash) throw new Error('Loopback read-only proxy required.');
  if (!['list', 'get'].includes(action)) throw new Error('Purchase order changes are disabled in the read-only preview.');
  const read = async (table, query = '') => {
    const output = [];
    for (let offset = 0; ; offset += 1000) {
      const response = await fetcher(`${baseUrl}/rest/v1/${table}?select=*&${query}`, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000), headers: { apikey: key, authorization: `Bearer ${key}`, range: `${offset}-${offset + 999}` } });
      const body = await response.json();
      if (!response.ok) {
        if (response.status === 404 && ['PGRST205', '42P01'].includes(body?.code)) return null;
        throw new Error(`Read-only purchase order read failed (${response.status}).`);
      }
      if (!Array.isArray(body)) throw new Error('Invalid purchase order read response.');
      output.push(...body);
      if (body.length < 1000) return output;
    }
  };
  const orders = await read('purchase_orders', action === 'get' ? `id=eq.${encodeURIComponent(id)}` : 'order=created_at.desc,id.desc');
  if (orders === null) {
    if (action === 'get') throw new Error('Purchase-order storage is not present in the live database.');
    return { orders: [], total: 0, pageSize: 20, sourceAvailable: false, notice: 'Purchase-order tables are not present in the live database. No purchase-order records can be displayed. This local preview does not create tables or records.' };
  }
  const search = String(filters.search || '').toLowerCase();
  const filtered = action === 'get' ? orders : orders.filter(o => (!search || `${o.po_number} ${o.supplier?.name || ''}`.toLowerCase().includes(search))
    && (!filters.status || o.status === filters.status) && (!filters.supplierId || o.supplier_id === filters.supplierId)
    && (!filters.from || o.po_date >= filters.from) && (!filters.to || o.po_date <= filters.to)
    && (!filters.receivable || ['Approved', 'Sent', 'Partially Received'].includes(o.status)));
  const pageRows = action === 'get' ? filtered : filtered.slice((Number(filters.page || 1) - 1) * 20, Number(filters.page || 1) * 20);
  const documents = await Promise.all(pageRows.map(async order => {
    const query = `purchase_order_id=eq.${encodeURIComponent(order.id)}`;
    const items = await read('purchase_order_items', `${query}&order=position.asc`);
    if (items === null) throw new Error('Purchase order items are unavailable in the live database.');
    if (action !== 'get') return { ...order, items };
    const [history, receipts] = await Promise.all([read('purchase_order_history', `${query}&order=id.asc`), read('purchase_order_entries', `${query}&order=received_at.asc,id.asc`)]);
    if (history === null || receipts === null) throw new Error('Purchase order history is unavailable in the live database.');
    return { ...order, items, history, receipts };
  }));
  if (action === 'get') {
    if (!documents[0]) throw new Error('Purchase order not found.');
    return documents[0];
  }
  return { orders: documents, total: filtered.length, pageSize: 20, sourceAvailable: true };
}
