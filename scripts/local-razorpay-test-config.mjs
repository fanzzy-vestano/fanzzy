import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnvFile } from './dev-test.mjs';

export function localRazorpayTestConfig(root, read = readFileSync) {
  let preference;
  try { preference = JSON.parse(read(join(root, '.local-writable-sandbox/razorpay-test.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { enabled: false }; throw error; }
  if (preference.enabled !== true) return { enabled: false };
  // Read only this pair. Test-project database settings and other credentials
  // from the file never enter the writable sandbox environment.
  const parsed = parseEnvFile(read(join(root, '.env.local.test'), 'utf8'));
  const keyId = parsed.env.RAZORPAY_KEY_ID || '', keySecret = parsed.env.RAZORPAY_KEY_SECRET || '';
  if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || /placeholder|disabled|synthetic|isolated/i.test(keyId)
    || keySecret.length < 12 || /placeholder|disabled|synthetic|replace_me/i.test(keySecret)) throw Error('Configure valid Razorpay Test Mode keys in the ignored .env.local.test file. Live Mode is forbidden.');
  return { enabled: true, keyId, keySecret };
}
