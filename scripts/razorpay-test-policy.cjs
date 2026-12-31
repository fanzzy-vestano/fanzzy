const loopback = value => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(value);

function testProxyConfiguration(env) {
  if (env.FANZZY_ENV !== 'local-test' || env.FANZZY_LOCAL_WRITABLE_SANDBOX !== '1'
    || env.FANZZY_LOCAL_RAZORPAY_TEST !== '1') throw Error('The Razorpay proxy requires the explicit local test sandbox.');
  const database = new URL(env.NEXT_PUBLIC_SUPABASE_URL || 'http://invalid.local');
  const proxy = new URL(env.FANZZY_RAZORPAY_TEST_PROXY_URL || 'http://invalid.local');
  const app = new URL(env.FANZZY_LOCAL_APP_ORIGIN || 'http://invalid.local');
  for (const url of [database, proxy, app]) {
    if (url.protocol !== 'http:' || !loopback(url.hostname) || !url.port || url.username || url.password || url.search || url.hash) {
      throw Error('Razorpay test mode requires loopback application, database and proxy URLs.');
    }
  }
  if (database.pathname !== '/local-db' || proxy.pathname !== '/' || app.pathname !== '/') throw Error('Invalid local test proxy path.');
  const key = env.RAZORPAY_KEY_ID || '', secret = env.RAZORPAY_KEY_SECRET || '';
  if (!/^rzp_test_[A-Za-z0-9]+$/.test(key) || /placeholder|disabled|synthetic|isolated/i.test(key)
    || secret.length < 12 || /placeholder|disabled|synthetic|replace_me/i.test(secret)) {
    throw Error('Real Razorpay Test Mode credentials are required; Live Mode keys are forbidden.');
  }
  const xKey = env.RAZORPAYX_KEY_ID || '', xSecret = env.RAZORPAYX_KEY_SECRET || '';
  const xAccount = env.RAZORPAYX_ACCOUNT_NUMBER || '';
  if ((xKey || xSecret || xAccount) && (!/^rzp_test_[A-Za-z0-9]+$/.test(xKey)
    || xSecret.length < 12 || !/^\d{10,24}$/.test(xAccount))) throw Error('RazorpayX requires valid Test Mode credentials and debit account.');
  return { origin: proxy.origin, appOrigin: app.origin, port: Number(proxy.port),
    authorization: 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64'),
    payoutAuthorization: xKey ? 'Basic ' + Buffer.from(`${xKey}:${xSecret}`).toString('base64') : null,
    payoutAccount: xAccount || null };
}

function testApiPath(path, method) {
  const url = new URL(path, 'https://api.razorpay.com');
  if (url.origin !== 'https://api.razorpay.com' || url.username || url.password || url.hash) throw Error('Only the fixed Razorpay API origin is allowed.');
  const read = /^\/v1\/(?:balance|orders(?:\/order_[A-Za-z0-9]+(?:\/payments)?)?|payments\/pay_[A-Za-z0-9]+(?:\/refunds(?:\/rfnd_[A-Za-z0-9]+)?)?)$/.test(url.pathname);
  const refund = /^\/v1\/payments\/pay_[A-Za-z0-9]+\/refund$/.test(url.pathname);
  const payout = url.pathname === '/v1/payouts' && method === 'POST'
    || /^\/v1\/payouts\/pout_[A-Za-z0-9]+$/.test(url.pathname) && method === 'GET';
  if (!(method === 'GET' && read) && !(method === 'POST' && (url.pathname === '/v1/orders' || refund)) && !payout) throw Error('This operation is unavailable in the local Razorpay test proxy.');
  if ([...url.searchParams.keys()].some(key => !['receipt', 'count', 'skip'].includes(key)) || (method === 'POST' && url.search)) throw Error('Unsupported test API query.');
  if (url.searchParams.has('count') && (!/^\d+$/.test(url.searchParams.get('count')) || Number(url.searchParams.get('count')) > 100)) throw Error('Invalid test API page size.');
  return url.pathname + url.search;
}

function proxyRequest(input, init = {}, env) {
  const configuration = testProxyConfiguration(env);
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin !== 'https://api.razorpay.com') throw Error('Only the fixed Razorpay API origin is allowed.');
  const method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
  const path = testApiPath(url.href, method);
  const headers = new Headers(init.headers || (typeof input === 'object' ? input.headers : undefined));
  const expectedAuthorization = path.startsWith('/v1/payouts') ? configuration.payoutAuthorization : configuration.authorization;
  if (!expectedAuthorization || headers.get('authorization') !== expectedAuthorization) throw Error('Test API requests must use the configured Test Mode credentials.');
  return { url: configuration.origin + path, init: { ...init, method, headers, redirect: 'error' } };
}

module.exports = { testProxyConfiguration, testApiPath, proxyRequest };
