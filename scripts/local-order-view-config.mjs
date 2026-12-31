import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// No source data is read for production builds, synthetic fixtures or other
// checkouts. The preference and copied IDs remain in ignored local files.
export function localOrderViewConfig(root, env = process.env, read = readFileSync) {
  const disabled = { view: '', copiedIds: '[]' };
  if (env.FANZZY_ENV !== 'local-test' || env.FANZZY_LOCAL_WRITABLE_SANDBOX !== '1'
    || env.NEXT_PUBLIC_FANZZY_DATA_MODE !== 'production-snapshot') return disabled;
  const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL || 'http://invalid.local');
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)
    || !url.port || url.pathname !== '/local-db') throw Error('Local order view requires a loopback sandbox.');
  let preference;
  try { preference = JSON.parse(read(join(root, '.local-writable-sandbox/order-view.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return disabled; throw error; }
  if (preference.mode === 'all-local-orders') return { view: preference.mode, copiedIds: '[]' };
  if (preference.mode !== 'copied-live-only') return disabled;
  const snapshot = JSON.parse(read(join(root, '.local-real-preview/orders-current.json'), 'utf8'));
  if (snapshot.version !== 1 || snapshot.source !== 'production-orders-read-only' || !Array.isArray(snapshot.settings)) {
    throw Error('Invalid copied local order history.');
  }
  const value = snapshot.settings.find(row => row.key === 'orders')?.value;
  const orders = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(orders) || !orders.every(order => typeof order?.id === 'string' && order.id)) {
    throw Error('Invalid copied local order IDs.');
  }
  return { view: preference.mode, copiedIds: JSON.stringify([...new Set(orders.map(order => order.id))]) };
}
