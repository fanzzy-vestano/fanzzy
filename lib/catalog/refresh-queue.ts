/** Bound UI waits and merge bursts of realtime/storage refresh notifications. */
export function withCatalogTimeout<T>(request: Promise<T>, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Catalog request timed out. Please retry.")), timeoutMs);
    request.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function createCatalogRefreshQueue(refresh: () => Promise<void>, onError: (error: unknown) => void) {
  let active = true;
  let running: Promise<void> | null = null;
  let queued = false;
  return {
    run() {
      if (!active) return Promise.resolve();
      if (running) { queued = true; return running; }
      running = (async () => {
        do {
          queued = false;
          try { await refresh(); } catch (error) { if (active) onError(error); }
        } while (active && queued);
      })().finally(() => { running = null; });
      return running;
    },
    dispose() { active = false; queued = false; },
  };
}
