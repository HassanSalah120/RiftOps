type JsonCacheEntry = { fetchedAt: number; staleAt: number; expiresAt: number; value: unknown };
const jsonCache = new Map<string, JsonCacheEntry>();
const jsonInflight = new Map<string, Promise<unknown>>();
// Versioned metadata & workspace cache. In-memory LRU holds large payloads too
// (instant tab switches), while persistent localStorage skips oversized entries.
const JSON_CACHE_PREFIX = 'riftops.apiCache.v2.';
const JSON_CACHE_MAX_BYTES = 20 * 1024 * 1024;
const JSON_MEMORY_MAX_ENTRIES = 64;
const JSON_STORAGE_MAX_ENTRY_CHARS = 1536 * 1024;
let currentAccountScope = '';

function touchMemoryCache(path: string, entry: JsonCacheEntry) {
  if (jsonCache.has(path)) jsonCache.delete(path);
  while (jsonCache.size >= JSON_MEMORY_MAX_ENTRIES) {
    const oldestKey = jsonCache.keys().next().value;
    if (!oldestKey) break;
    jsonCache.delete(oldestKey);
  }
  jsonCache.set(path, entry);
}

function readPersistedCache(path: string): JsonCacheEntry | null {
  try {
    const persisted = localStorage.getItem(`${JSON_CACHE_PREFIX}${path}`);
    if (!persisted) return null;
    const entry = JSON.parse(persisted) as JsonCacheEntry;
    if (!entry || typeof entry !== 'object' || !Number.isFinite(entry.expiresAt)) {
      localStorage.removeItem(`${JSON_CACHE_PREFIX}${path}`);
      return null;
    }
    if (entry.expiresAt <= Date.now()) {
      localStorage.removeItem(`${JSON_CACHE_PREFIX}${path}`);
      return null;
    }
    touchMemoryCache(path, entry);
    return entry;
  } catch {
    return null;
  }
}

function persistJSONCache(path: string, entry: JsonCacheEntry): number {
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length > JSON_STORAGE_MAX_ENTRY_CHARS) {
      return serialized.length;
    }
    localStorage.setItem(`${JSON_CACHE_PREFIX}${path}`, serialized);
    const entries = Object.keys(localStorage)
      .filter((key) => key.startsWith(JSON_CACHE_PREFIX))
      .map((key) => {
        const raw = localStorage.getItem(key) || '';
        let expiresAt = 0;
        try { expiresAt = Number((JSON.parse(raw) as JsonCacheEntry).expiresAt) || 0; } catch { /* remove malformed entries below */ }
        return { key, raw, expiresAt };
      });
    let total = entries.reduce((sum, item) => sum + item.raw.length + item.key.length, 0);
    entries.sort((a, b) => a.expiresAt - b.expiresAt);
    for (const item of entries) {
      if (total <= JSON_CACHE_MAX_BYTES) break;
      localStorage.removeItem(item.key);
      total -= item.raw.length + item.key.length;
    }
    return serialized.length;
  } catch {
    return 0;
  }
}

export function clearCachedJSON() {
  jsonCache.clear();
  try {
    Object.keys(localStorage).filter((key) => key.startsWith('riftops.apiCache.')).forEach((key) => localStorage.removeItem(key));
  } catch { /* Optional persistent cache. */ }
}

export function invalidateCachedJSON(prefix?: string) {
  if (!prefix) {
    clearCachedJSON();
    return;
  }
  for (const key of [...jsonCache.keys()]) {
    if (key.startsWith(prefix)) jsonCache.delete(key);
  }
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith(`${JSON_CACHE_PREFIX}${prefix}`))
      .forEach((key) => localStorage.removeItem(key));
  } catch { /* Optional persistent cache. */ }
}

export function setCacheAccountScope(scope: string) {
  const normalized = scope.trim();
  if (normalized === currentAccountScope) return;
  const previous = currentAccountScope;
  currentAccountScope = normalized;
  if (!previous) return;
  // Clear account-scoped LCU & profile caches when switching LoL accounts,
  // while keeping static DDragon / DataDragon assets intact.
  invalidateCachedJSON('/api/lcu/');
  invalidateCachedJSON('/api/profiles');
  invalidateCachedJSON('/api/profile-presets');
}

export function peekCachedJSON<T>(path: string, allowStale = true): { value: T; stale: boolean } | null {
  const now = Date.now();
  const mem = jsonCache.get(path);
  const entry = mem && mem.expiresAt > now ? mem : readPersistedCache(path);
  if (!entry || entry.expiresAt <= now) return null;
  const stale = (entry.staleAt || entry.expiresAt) <= now;
  if (stale && !allowStale) return null;
  return { value: entry.value as T, stale };
}

export interface SWRFetchOptions<T> {
  staleMs?: number;
  ttlMs?: number;
  force?: boolean;
  signal?: AbortSignal;
  errorFallback?: string;
  onUpdate?: (value: T) => void;
}

export async function fetchSWRJSON<T>(path: string, options: SWRFetchOptions<T> = {}): Promise<T> {
  const staleMs = Math.max(0, options.staleMs ?? 30_000);
  const ttlMs = Math.max(staleMs, options.ttlMs ?? 10 * 60_000);
  const hit = !options.force ? peekCachedJSON<T>(path, true) : null;

  const loadNetwork = async (): Promise<T> => {
    const pending = jsonInflight.get(path);
    if (pending) return pending as Promise<T>;
    const request = (async () => {
      const res = await fetch(path, { signal: options.signal, cache: 'no-store' });
      if (!res.ok) throw new Error((await res.text()).trim() || options.errorFallback || `Request failed: ${path}`);
      const value = await res.json() as T;
      const now = Date.now();
      const entry: JsonCacheEntry = { value, fetchedAt: now, staleAt: now + staleMs, expiresAt: now + ttlMs };
      touchMemoryCache(path, entry);
      persistJSONCache(path, entry);
      return value;
    })();
    jsonInflight.set(path, request);
    try {
      return await request;
    } finally {
      jsonInflight.delete(path);
    }
  };

  if (hit) {
    if (hit.stale) {
      void loadNetwork().then((fresh) => {
        options.onUpdate?.(fresh);
      }).catch(() => undefined);
    }
    return hit.value;
  }

  return loadNetwork();
}

export async function fetchCachedJSON<T>(path: string, ttlMs: number): Promise<T> {
  return fetchSWRJSON<T>(path, { staleMs: ttlMs, ttlMs });
}

export async function fetchGameDataJSON<T>(path: string, ttlMs = 6 * 60 * 60 * 1000): Promise<T> {
  return fetchSWRJSON<T>(path, { staleMs: ttlMs, ttlMs });
}

export async function expansionJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  if (method === 'GET' && !init?.body) {
    return fetchSWRJSON<T>(path, { staleMs: 30_000, ttlMs: 7 * 24 * 60 * 60 * 1000, signal: init?.signal ?? undefined, errorFallback: 'League capability is unavailable' });
  }
  const response = await fetch(path, { cache: 'no-store', ...init });
  if (!response.ok) throw new Error((await response.text()).trim() || 'League capability is unavailable');
  return response.json() as Promise<T>;
}
