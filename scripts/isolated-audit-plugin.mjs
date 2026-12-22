// Browser requests must remain local as well as the guarded Node process.
export function isolatedAuditPlugin() {
  const origin = new URL(process.env.FANZZY_LOCAL_APP_ORIGIN || 'http://127.0.0.1:3035');
  if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(origin.hostname) || !origin.port) throw Error('Loopback audit origin required');
  const websocketOrigin = origin.origin.replace(/^http:/, 'ws:');
  return {
    name: 'fanzzy-isolated-audit',
    configureServer(server) {
      server.middlewares.use((_request, response, next) => {
        response.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ${websocketOrigin}; frame-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'`);
        next();
      });
    },
  };
}
