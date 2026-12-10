export function createLifecycle({ start, cleanup }) {
  let state = 'idle';
  let error = null;
  let startPromise = null;
  let stopPromise = null;
  let controller = null;

  return {
    start() {
      if (state === 'stopping') return Promise.reject(new Error('Runtime is shutting down'));
      if (startPromise) return startPromise;
      state = 'starting';
      error = null;
      controller = new AbortController();
      const signal = controller.signal;
      startPromise = (async () => {
        try {
          const result = await start(signal);
          if (signal.aborted || state === 'stopping') throw new Error('Runtime startup aborted');
          state = 'running';
          return result;
        } catch (cause) {
          const failure = cause instanceof Error ? cause : new Error(String(cause));
          error = failure.message;
          if (state !== 'stopping') state = 'idle';
          try {
            await cleanup();
          } catch (cleanupError) {
            error = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
          }
          throw failure;
        }
      })().finally(() => {
        startPromise = null;
        controller = null;
      });
      return startPromise;
    },

    stop() {
      if (stopPromise) return stopPromise;
      const starting = startPromise;
      state = 'stopping';
      controller?.abort(new Error('Runtime is shutting down'));
      stopPromise = (async () => {
        if (starting) await starting.catch(() => {});
        await cleanup();
        state = 'stopped';
      })().finally(() => {
        stopPromise = null;
      });
      return stopPromise;
    },

    isReady() {
      return state === 'running';
    },

    get state() {
      return state;
    },

    get error() {
      return error;
    },
  };
}
