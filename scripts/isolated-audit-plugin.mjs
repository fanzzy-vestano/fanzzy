// Browser requests must remain local as well as the guarded Node process.
import testPolicy from './razorpay-test-policy.cjs';

export function localPreviewNavigationRedirect(request, origin) {
  if (!['GET', 'HEAD'].includes(request.method) || !request.headers.accept?.includes('text/html')) return null;
  try {
    const canonical = new URL(origin), incoming = new URL(`http://${request.headers.host}`);
    if (canonical.protocol !== 'http:' || canonical.pathname !== '/' || !canonical.port
      || !['localhost', '127.0.0.1'].includes(canonical.hostname)
      || !['localhost', '127.0.0.1'].includes(incoming.hostname)
      || incoming.port !== canonical.port || incoming.origin === canonical.origin
      || incoming.username || incoming.password) return null;
    const target = new URL(request.url, canonical);
    if (target.origin !== canonical.origin || (target.pathname !== '/' && !/^\/(?:admin|pos|vendor|vendors|collections|track-order)(?:\/|$)/.test(target.pathname))) return null;
    // A local browser tunnel can retain the numeric upstream Host header after
    // following the localhost redirect. Mark it once to avoid a redirect loop.
    if (target.searchParams.get('local-origin') === canonical.hostname) return null;
    target.searchParams.set('local-origin', canonical.hostname);
    return target.href;
  } catch { return null; }
}

export function auditContentSecurityPolicy(origin, env = {}) {
  const url = new URL(origin);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || !url.port) throw Error('Loopback audit origin required');
  const test = env.FANZZY_LOCAL_RAZORPAY_TEST === '1';
  if (test) testPolicy.testProxyConfiguration(env);
  const websocketOrigin = url.origin.replace(/^http:/, 'ws:');
  return `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'${test ? ' https://checkout.razorpay.com' : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:${test ? ' https://cdn.razorpay.com https://checkout.razorpay.com https://api.razorpay.com' : ''}; font-src 'self' data:; connect-src 'self' ${websocketOrigin}${test ? ' https://api.razorpay.com https://checkout.razorpay.com https://lumberjack.razorpay.com' : ''}; frame-src 'self'${test ? ' https://api.razorpay.com https://checkout.razorpay.com' : ''}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'`;
}

export function isolatedAuditPlugin() {
  const origin = new URL(process.env.FANZZY_LOCAL_APP_ORIGIN || 'http://127.0.0.1:3035');
  if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(origin.hostname) || !origin.port) throw Error('Loopback audit origin required');
  const contentSecurityPolicy = auditContentSecurityPolicy(origin.origin, process.env);
  return {
    name: 'fanzzy-isolated-audit',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        response.setHeader('Content-Security-Policy', contentSecurityPolicy);
        const destination = process.env.FANZZY_LOCAL_WRITABLE_SANDBOX === '1'
          ? localPreviewNavigationRedirect(request, origin.origin) : null;
        if (destination) {
          response.writeHead(307, { location: destination, 'cache-control': 'no-store' });
          response.end();
          return;
        }
        next();
      });
    },
  };
}
