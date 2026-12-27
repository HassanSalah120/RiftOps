export type PrimaryUIState =
  | 'offline'
  | 'permission'
  | 'unconfigured'
  | 'loading'
  | 'error'
  | 'no-results'
  | 'empty'
  | 'ready';

export interface UIStateInput {
  /** Whether usable cached or loaded data is already present in memory. */
  hasData: boolean;
  /** True while a fetch/sync is in flight. */
  loading: boolean;
  /** Initial / fatal error message when fetch fails. */
  error?: string | null;
  /** True when LCU or required backend connection is offline. */
  offline?: boolean;
  /** True when the feature is restricted (e.g. Phone Companion read-only vs desktop). */
  permissionRestricted?: boolean;
  /** True when a required setup prerequisite (e.g. API key or initial wizard) is missing. */
  unconfigured?: boolean;
  /** True when user-entered search or filter criteria are active. */
  hasActiveFilters?: boolean;
  /** Total items before filtering (helps separate true empty vs zero search matches). */
  totalCount?: number;
}

export interface ResolvedUIState {
  primary: PrimaryUIState;
  /** True when cached/existing content should remain visible while background sync runs. */
  isRefreshing: boolean;
  /** Non-null when an update failed while stale cached/previous content remains rendered. */
  partialError: string | null;
  /** True when showing cached/previous data while offline/disconnected. */
  isOfflineStale: boolean;
}

/**
 * Resolves the authoritative view state without discarding loaded/cached data
 * during background refreshes or transient errors.
 */
export function resolveUIState(input: UIStateInput): ResolvedUIState {
  const {
    hasData,
    loading,
    error,
    offline = false,
    permissionRestricted = false,
    unconfigured = false,
    hasActiveFilters = false,
    totalCount = 0,
  } = input;

  const cleanError = typeof error === 'string' && error.trim() ? error.trim() : null;

  if (permissionRestricted && !hasData) {
    return { primary: 'permission', isRefreshing: false, partialError: null, isOfflineStale: false };
  }

  if (unconfigured && !hasData) {
    return { primary: 'unconfigured', isRefreshing: false, partialError: null, isOfflineStale: false };
  }

  if (offline && !hasData) {
    return { primary: 'offline', isRefreshing: false, partialError: cleanError, isOfflineStale: false };
  }

  if (!hasData && loading) {
    return { primary: 'loading', isRefreshing: false, partialError: null, isOfflineStale: false };
  }

  if (!hasData && cleanError) {
    return { primary: 'error', isRefreshing: false, partialError: null, isOfflineStale: false };
  }

  if (!hasData) {
    const filteredToZero = hasActiveFilters && totalCount > 0;
    return {
      primary: filteredToZero ? 'no-results' : hasActiveFilters ? 'no-results' : 'empty',
      isRefreshing: loading,
      partialError: null,
      isOfflineStale: offline,
    };
  }

  return {
    primary: 'ready',
    isRefreshing: loading,
    partialError: cleanError,
    isOfflineStale: offline,
  };
}

export function formatRelativeAge(timestampMs: number | null | undefined, nowMs = Date.now()): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return '';
  const deltaSec = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (deltaSec < 10) return 'Updated just now';
  if (deltaSec < 60) return `Updated ${deltaSec}s ago`;
  const mins = Math.round(deltaSec / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return `Updated ${hrs}h ago`;
}
