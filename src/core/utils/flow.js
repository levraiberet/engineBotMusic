// Two tools for bursts: Discord rate-limits repeated edits, and racing writes lose data.

// ------------------------------------ COALESCE ------------------------------------

// Run a job at most once per window per key; the freshest queued job wins.

const windows = new Map(); // key -> { next, timer }

export function coalesce(key, delay, job) {
  const slot = windows.get(key);
  if (slot) {
    slot.next = job; // a window is open: only the freshest job survives it
    return;
  }

  windows.set(key, { next: null, timer: null });
  fire(key, job);
  arm(key, delay);
}

function arm(key, delay) {
  const slot = windows.get(key);
  slot.timer = setTimeout(() => {
    const { next } = slot;
    if (!next) {
      windows.delete(key); // quiet window: the next call leads again, instantly
      return;
    }
    slot.next = null;
    fire(key, next);
    arm(key, delay); // sustained traffic keeps the one-per-window rhythm
  }, delay);
}

function fire(key, job) {
  Promise.resolve()
    .then(job)
    .catch((error) => console.error(`coalesce(${key}) job failed:`, error));
}

// ------------------------------------ LOCK ------------------------------------

// Run jobs for one key in order, so racing clicks don't overwrite each other.

const chains = new Map(); // key -> tail of the queue

export function withLock(key, job) {
  const chain = (chains.get(key) || Promise.resolve()).catch(() => {}).then(job);
  chains.set(key, chain);

  // then(fn, fn), not finally(): finally() turns a job error into an unhandled rejection.
  const cleanup = () => {
    if (chains.get(key) === chain) chains.delete(key); // last job out drops the queue
  };
  chain.then(cleanup, cleanup);
  return chain;
}
