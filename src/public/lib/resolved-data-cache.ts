/**
 * Cache of fully resolved plain values for public SSR loaders.
 *
 * Cloudflare Workers bind I/O (fetch, response bodies, and the promises
 * that await them) to the request that created them. A module-level
 * in-flight Promise is shared by the next visitor: awaiting it throws
 * "Cannot perform I/O on behalf of a different request" or never settles
 * after the first request's context ends. Store only finished JSON-like
 * values. On a miss, each request starts its own fetch.
 */

export const PUBLIC_FETCH_TIMEOUT_MS = 8_000;

export type ResolvedEntry<T> = { at: number; value: T };

export function isPromiseLike(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/** Path of a Promise, Response, or stream anywhere in `value`, or null. */
export function findPromisePath(value: unknown): string | null {
  return findPromisePathAt(value, "$", new WeakSet());
}

function findPromisePathAt(value: unknown, path: string, seen: WeakSet<object>): string | null {
  if (isPromiseLike(value)) return path;
  if (typeof Response !== "undefined" && value instanceof Response) return path;
  if (typeof ReadableStream !== "undefined" && value instanceof ReadableStream) return path;
  if (!value || typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = findPromisePathAt(value[i], `${path}[${i}]`, seen);
      if (found) return found;
    }
    return null;
  }
  if (value instanceof Map) {
    for (const [key, child] of value) {
      const found = findPromisePathAt(child, `${path}.get(${String(key)})`, seen);
      if (found) return found;
    }
    return null;
  }
  if (value instanceof Set) {
    let i = 0;
    for (const child of value) {
      const found = findPromisePathAt(child, `${path}.set[${i}]`, seen);
      if (found) return found;
      i += 1;
    }
    return null;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const found = findPromisePathAt(child, `${path}.${key}`, seen);
    if (found) return found;
  }
  return null;
}

export type ResolvedCache<T> = {
  readFresh(now: number, ttlMs: number): T | undefined;
  readStale(): T | undefined;
  store(value: T, at: number): void;
  snapshot(): ResolvedEntry<T> | null;
  reset(): void;
};

export function createResolvedCache<T>(label: string): ResolvedCache<T> {
  let entry: ResolvedEntry<T> | null = null;
  return {
    readFresh(now, ttlMs) {
      if (!entry) return undefined;
      if (now - entry.at >= ttlMs) return undefined;
      return entry.value;
    },
    readStale() {
      return entry ? entry.value : undefined;
    },
    store(value, at) {
      const blocked = findPromisePath(value);
      if (blocked) {
        throw new Error(`[${label}] refused to cache a Promise or stream at ${blocked}`);
      }
      entry = { at, value };
    },
    snapshot() {
      return entry;
    },
    reset() {
      entry = null;
    },
  };
}

/**
 * Race `work` against a timer. The caller's request stops waiting at
 * `timeoutMs`. A later rejection from the abandoned fetch is swallowed
 * so it cannot surface as an unhandled rejection after this request ends.
 */
export function withTimeout<T>(work: PromiseLike<T>, timeoutMs: number, label: string): Promise<T> {
  const promise = Promise.resolve(work);
  if (!(timeoutMs > 0) || !Number.isFinite(timeoutMs)) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`[${label}] timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  const guarded = promise.then(
    (value) => value,
    (error: unknown) => {
      throw error;
    },
  );
  void guarded.catch(() => {
    /* Timeout already settled the caller. A late rejection stays here. */
  });
  return Promise.race([guarded, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export async function loadResolved<T>(opts: {
  cache: ResolvedCache<T>;
  ttlMs: number;
  timeoutMs?: number;
  label: string;
  fetcher: () => Promise<T>;
  fallback: T;
  isFresh?: (entry: ResolvedEntry<T>, now: number) => boolean;
  shouldStore?: (value: T) => boolean;
  /** Test clock. Production omits this and uses Date.now(). */
  now?: number;
}): Promise<T> {
  const now = opts.now ?? Date.now();
  const current = opts.cache.snapshot();
  const fresh = current
    ? opts.isFresh
      ? opts.isFresh(current, now)
      : now - current.at < opts.ttlMs
    : false;
  if (current && fresh) return current.value;

  // Local to this call. Never assigned to a module-level variable.
  try {
    const value = await withTimeout(
      opts.fetcher(),
      opts.timeoutMs ?? PUBLIC_FETCH_TIMEOUT_MS,
      opts.label,
    );
    if (!opts.shouldStore || opts.shouldStore(value)) {
      opts.cache.store(value, opts.now ?? Date.now());
    }
    return value;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const labeled = message.includes(`[${opts.label}]`) ? message : `[${opts.label}] ${message}`;
    const stale = opts.cache.readStale();
    if (stale !== undefined) {
      console.warn(`${labeled}; serving last good cache`);
      return stale;
    }
    console.warn(`${labeled}; serving fallback`);
    return opts.fallback;
  }
}
