/* eslint-disable @typescript-eslint/no-require-imports -- Node --require preloads must install these synchronous CommonJS transport guards before application imports. */
// App child process may contact only its loopback proxy. Production secrets
// and external transports are confined to the parent GET-only proxy.
const loopback = host => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(host || '').toLowerCase());
const allowedUrl = input => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.protocol !== 'http:' || !loopback(url.hostname)) throw new Error('External network disabled in local read-only app.');
};
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => { allowedUrl(input); return originalFetch(input, init); };
for (const name of ['node:http', 'node:https']) {
  const transport = require(name);
  for (const method of ['request', 'get']) {
    const original = transport[method];
    transport[method] = function(input, ...args) {
      if (typeof input === 'string' || input instanceof URL) allowedUrl(input);
      else if (name === 'node:https' || !loopback(input.hostname || input.host || 'localhost')) throw new Error('External HTTP disabled in local read-only app.');
      return original.call(this, input, ...args);
    };
  }
}
const net = require('node:net');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  let options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === 'object' ? options.host || 'localhost' : typeof args[1] === 'string' ? args[1] : 'localhost';
  if (!loopback(host)) throw new Error('External sockets disabled in local read-only app.');
  return connect.apply(this, args);
};
