export type JsonObject = Record<string, unknown>;

export function asRecord(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

export function asRecords(value: unknown): JsonObject[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is JsonObject => Boolean(item && typeof item === 'object' && !Array.isArray(item)));
  }
  if (value && typeof value === 'object') {
    return Object.values(value as JsonObject).filter(
      (item): item is JsonObject => Boolean(item && typeof item === 'object' && !Array.isArray(item)),
    );
  }
  return [];
}

export function readText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

export function readNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function errorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error
    ? readText((error as { code?: unknown }).code)
    : '';
}

export function isAbortError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'name' in error &&
      (error as { name?: unknown }).name === 'AbortError',
  );
}

export function errorMessage(error: unknown, fallback = 'Request failed'): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg;
    }
  }
  return fallback;
}

export type ErrorKind = 'offline' | 'permission' | 'timeout' | 'not-found' | 'error';

export function friendlyErrorMessage(
  error: unknown,
  fallback = 'Something went wrong while loading this view.',
): { kind: ErrorKind; message: string } {
  if (isAbortError(error)) {
    return { kind: 'timeout', message: 'Request timed out. Check your connection and try again.' };
  }
  const raw = errorMessage(error, '').trim();
  const code = errorCode(error).toUpperCase();
  const lower = raw.toLowerCase();

  if (
    code === 'OFFLINE' ||
    lower.includes('lcu not connected') ||
    lower.includes('league client') && lower.includes('unavailable') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('econnrefused') ||
    lower.includes('service unavailable') ||
    lower.includes('http 503')
  ) {
    return {
      kind: 'offline',
      message: raw || 'League Client or RiftOps backend is unavailable. Connect League and retry.',
    };
  }

  if (
    code === 'FORBIDDEN' ||
    code === 'DESKTOP_ONLY' ||
    lower.includes('desktop only') ||
    lower.includes('phone companion') && lower.includes('only') ||
    lower.includes('forbidden') ||
    lower.includes('unauthorized') ||
    lower.includes('http 401') ||
    lower.includes('http 403')
  ) {
    return {
      kind: 'permission',
      message: raw || 'This action is only available from the RiftOps desktop app.',
    };
  }

  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('http 504')) {
    return { kind: 'timeout', message: raw || 'The request took too long. Please retry.' };
  }

  if (lower.includes('http 404') || lower.includes('not found')) {
    return { kind: 'not-found', message: raw || 'The requested League data is not available yet.' };
  }

  if (!raw || raw === '[object Object]') {
    return { kind: 'error', message: fallback };
  }

  return { kind: 'error', message: raw };
}
