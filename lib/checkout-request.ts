// Bound both the connection and response body: a stalled payment service must
// never leave checkout disabled indefinitely. Do not retry payment writes here.
export async function checkoutRequest(
  request: (signal: AbortSignal) => Promise<Response>,
  timeoutMs = 20_000,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const response = await request(controller.signal);
        const body = await response.arrayBuffer();
        return new Response([204, 205, 304].includes(response.status) ? null : body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("Payment service took too long to respond. Check My orders before trying again."));
          controller.abort();
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
