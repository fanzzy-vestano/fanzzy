export const catalogRequestTimeoutMs = 8000;

export async function withCatalogTimeout<T>(request: Promise<T>, timeoutMs = catalogRequestTimeoutMs): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The catalog is taking too long to load.")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Realtime, storage and focus events share one refresh. Events arriving while
// it runs request one more pass, so the last change is still picked up.
export function createCatalogRefreshQueue(refresh: () => Promise<void>, onError: (error: unknown) => void) {
  let running: Promise<void> | null = null;
  let queued = false;
  let disposed = false;
  return {
    run() {
      if (disposed) return Promise.resolve();
      if (running) {
        queued = true;
        return running;
      }
      running = (async () => {
        do {
          queued = false;
          try {
            await refresh();
          } catch (error) {
            if (!disposed) onError(error);
          }
        } while (!disposed && queued);
      })().finally(() => { running = null; });
      return running;
    },
    dispose() { disposed = true; queued = false; },
  };
}
