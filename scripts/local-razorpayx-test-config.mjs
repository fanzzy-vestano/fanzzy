import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Optional, local-only credentials. This file is ignored by Git and never read
// from the production environment or the payment gateway configuration.
export function localRazorpayXTestConfig(root) {
  const path = join(root, '.local-writable-sandbox', 'razorpayx-test.json');
  if (!existsSync(path)) return { enabled: false };
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (!/^rzp_test_[A-Za-z0-9]+$/.test(data.keyId || '') ||
      typeof data.keySecret !== 'string' || data.keySecret.length < 12 ||
      !/^\d{10,24}$/.test(data.accountNumber || ''))
    throw Error('The local RazorpayX file must contain Test Mode keyId, keySecret and accountNumber.');
  return { enabled: true, keyId: data.keyId, keySecret: data.keySecret, accountNumber: data.accountNumber };
}
