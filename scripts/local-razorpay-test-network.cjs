/* eslint-disable @typescript-eslint/no-require-imports -- Node --require preload installs the guard before any application imports. */
const { proxyRequest, testProxyConfiguration } = require('./razorpay-test-policy.cjs');
testProxyConfiguration(process.env);
require('./live-readonly-network.cjs');
const guardedFetch = globalThis.fetch;
// The app still cannot open external sockets. Only provider fetches using its
// configured Test Mode credentials are redirected to the loopback test proxy.
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin === 'https://api.razorpay.com') {
    const request = proxyRequest(input, init, process.env);
    return guardedFetch(request.url, request.init);
  }
  return guardedFetch(input, init);
};
