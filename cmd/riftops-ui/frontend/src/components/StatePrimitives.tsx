import type { ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Inbox,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  SearchX,
  Sliders,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import type { ResolvedUIState } from '../lib/uiState.ts';
import type { Tab } from '../types.ts';

export type BannerKind =
  | 'refreshing'
  | 'error'
  | 'partial-error'
  | 'offline'
  | 'permission'
  | 'unconfigured'
  | 'success'
  | 'warning'
  | 'info';

const BANNER_ICONS: Record<BannerKind, LucideIcon> = {
  refreshing: Loader2,
  error: AlertCircle,
  'partial-error': AlertCircle,
  offline: WifiOff,
  permission: Lock,
  unconfigured: Sliders,
  success: CheckCircle2,
  warning: AlertCircle,
  info: Info,
};

export function StateBanner({
  kind,
  title,
  message,
  actionLabel,
  onAction,
  actionDisabled = false,
  compact = false,
  className = '',
  secondaryAction,
}: {
  kind: BannerKind;
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  compact?: boolean;
  className?: string;
  secondaryAction?: ReactNode;
}) {
  const Icon = BANNER_ICONS[kind];
  const isAlert = kind === 'error' || kind === 'partial-error' || kind === 'offline';

  return (
    <div
      className={`ro-state-banner ro-state-banner--${kind} ${compact ? 'ro-state-banner--compact' : ''} ${className}`.trim()}
      role={isAlert ? 'alert' : 'status'}
      aria-live={isAlert ? 'assertive' : 'polite'}
    >
      <div className="ro-state-banner__lead">
        <Icon
          className={`ro-state-banner__icon ${kind === 'refreshing' ? 'animate-spin' : ''}`.trim()}
          aria-hidden="true"
        />
        <div className="ro-state-banner__copy">
          {title && <strong>{title}</strong>}
          <span>{message}</span>
        </div>
      </div>
      {(onAction || secondaryAction) && (
        <div className="ro-state-banner__actions">
          {secondaryAction}
          {onAction && (
            <button
              type="button"
              className="ro-btn-ghost text-xs py-1 px-2.5"
              disabled={actionDisabled}
              onClick={onAction}
            >
              {kind === 'error' || kind === 'partial-error' ? (
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
              ) : null}
              <span>{actionLabel ?? 'Retry'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export type StatePanelKind = 'error' | 'offline' | 'permission' | 'unconfigured' | 'empty' | 'no-results';

const PANEL_DEFAULT_ICONS: Record<StatePanelKind, LucideIcon> = {
  error: AlertCircle,
  offline: WifiOff,
  permission: Lock,
  unconfigured: Sliders,
  empty: Inbox,
  'no-results': SearchX,
};

export function StatePanel({
  kind,
  icon,
  title,
  description,
  action,
  secondaryAction,
  compact = false,
  className = '',
}: {
  kind: StatePanelKind;
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  const Icon = icon ?? PANEL_DEFAULT_ICONS[kind];
  const isAlert = kind === 'error' || kind === 'offline';

  return (
    <div
      className={`ro-state-panel ro-state-panel--${kind} ${compact ? 'ro-state-panel--compact' : ''} ${className}`.trim()}
      role={isAlert ? 'alert' : 'status'}
      aria-live="polite"
    >
      <div className="ro-state-panel__icon">
        <Icon aria-hidden="true" />
      </div>
      <div className="ro-state-panel__copy">
        <strong>{title}</strong>
        <p>{description}</p>
      </div>
      {(action || secondaryAction) && (
        <div className="ro-state-panel__actions">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

export type StandbyHighlight = {
  icon: LucideIcon;
  title: string;
  detail: string;
};

export function OfflineStandby({
  icon = WifiOff,
  badge = 'Client Offline',
  title,
  description,
  primaryAction,
  secondaryAction,
  highlights = [],
  className = '',
}: {
  icon?: LucideIcon;
  badge?: string;
  title: string;
  description: string;
  primaryAction?: ReactNode;
  secondaryAction?: ReactNode;
  highlights?: StandbyHighlight[];
  className?: string;
}) {
  const Icon = icon;
  return (
    <section className={`ro-standby ro-glass-panel ${className}`.trim()} role="status" aria-live="polite">
      <div className="ro-standby__hero">
        <div className="ro-standby__lead">
          <div className="ro-standby__badge-row">
            <span className="ro-standby__pill">
              <i aria-hidden="true" />
              <span>{badge}</span>
            </span>
          </div>
          <div className="ro-standby__title-row">
            <span className="ro-standby__icon" aria-hidden="true">
              <Icon />
            </span>
            <div className="ro-standby__copy">
              <h2>{title}</h2>
              <p>{description}</p>
            </div>
          </div>
        </div>

        {(primaryAction || secondaryAction) && (
          <div className="ro-standby__actions">
            {primaryAction}
            {secondaryAction}
          </div>
        )}
      </div>

      {highlights.length > 0 && (
        <div className="ro-standby__highlights">
          {highlights.map((item) => {
            const HighlightIcon = item.icon;
            return (
              <div key={item.title} className="ro-standby__highlight">
                <span className="ro-standby__highlight-icon" aria-hidden="true">
                  <HighlightIcon />
                </span>
                <div className="min-w-0">
                  <strong>{item.title}</strong>
                  <p>{item.detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function RefreshIndicator({
  refreshing,
  label = 'Refreshing live data…',
  idleLabel,
  error,
  onRetry,
  className = '',
}: {
  refreshing: boolean;
  label?: string;
  idleLabel?: string;
  error?: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  if (!refreshing && !idleLabel && !error) return null;

  return (
    <div
      className={`ro-refresh-strip ${refreshing ? 'is-refreshing' : ''} ${className}`.trim()}
      role={error ? 'alert' : 'status'}
      aria-live="polite"
    >
      {refreshing && <span className="ro-refresh-strip__bar" aria-hidden="true" />}
      <span className="inline-flex items-center gap-2 min-w-0">
        {refreshing ? (
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
        ) : error ? (
          <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
        ) : null}
        <span className="truncate">
          {refreshing ? label : error ? error : idleLabel}
        </span>
      </span>
      {error && onRetry && !refreshing && (
        <button
          type="button"
          className="ro-btn-ghost text-[11px] py-0.5 px-2 shrink-0"
          onClick={onRetry}
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function DisabledHint({
  reason,
  id,
  className = '',
}: {
  reason?: string | null;
  id?: string;
  className?: string;
}) {
  if (!reason) return null;
  return (
    <span id={id} className={`ro-disabled-hint ${className}`.trim()} role="note">
      <Lock aria-hidden="true" />
      <span>{reason}</span>
    </span>
  );
}

export function PaginationBar({
  shown,
  total,
  itemLabel = 'items',
  loading = false,
  hasMore = false,
  onLoadMore,
  loadMoreLabel = 'Load more',
  className = '',
}: {
  shown: number;
  total: number;
  itemLabel?: string;
  loading?: boolean;
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadMoreLabel?: string;
  className?: string;
}) {
  return (
    <div className={`ro-pagination ${className}`.trim()} role="navigation" aria-label={`${itemLabel} pagination`}>
      <span>
        Showing <strong>{shown}</strong> of <strong>{total}</strong> {itemLabel}
      </span>
      {hasMore && onLoadMore && (
        <button
          type="button"
          className="ro-btn-ghost text-xs py-1 px-3"
          disabled={loading}
          aria-busy={loading}
          onClick={onLoadMore}
        >
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
          <span>{loading ? 'Loading…' : loadMoreLabel}</span>
        </button>
      )}
    </div>
  );
}

export function Skeleton({
  className = '',
  width,
  height,
}: {
  className?: string;
  width?: string | number;
  height?: string | number;
}) {
  return (
    <span
      className={`ro-skeleton block ${className}`.trim()}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

export function SkeletonKpiStrip({ count = 4 }: { count?: number }) {
  return (
    <div className="ro-skeleton-kpi-strip" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="ro-skeleton-card">
          <Skeleton className="ro-skeleton--line" width="54%" />
          <Skeleton className="ro-skeleton--title" width="42%" height={26} />
          <Skeleton className="ro-skeleton--line" width="76%" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className="ro-skeleton-card" aria-hidden="true">
      <div className="flex items-center gap-3">
        <Skeleton className="ro-skeleton--circle" width={40} height={40} />
        <div className="flex-1 space-y-2">
          <Skeleton className="ro-skeleton--line" width="58%" height={14} />
          <Skeleton className="ro-skeleton--line" width="38%" />
        </div>
      </div>
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton
          key={index}
          className="ro-skeleton--line"
          width={index === rows - 1 ? '66%' : '100%'}
        />
      ))}
    </div>
  );
}

export function SkeletonRowList({ count = 5 }: { count?: number }) {
  return (
    <div className="ro-skeleton-rows" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="ro-skeleton-row">
          <Skeleton className="ro-skeleton--circle" width={36} height={36} />
          <div className="flex-1 space-y-2">
            <Skeleton className="ro-skeleton--line" width={index % 2 === 0 ? '42%' : '55%'} height={14} />
            <Skeleton className="ro-skeleton--line" width="28%" />
          </div>
          <Skeleton className="ro-skeleton--pill" width={78} height={24} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5 }: { rows?: number }) {
  return <SkeletonRowList count={rows} />;
}

export function SkeletonChart() {
  const heights = ['42%', '74%', '56%', '88%', '64%', '92%', '52%', '68%'];
  return (
    <div className="ro-skeleton-chart" aria-hidden="true">
      {heights.map((height, index) => (
        <span key={index} className="ro-skeleton ro-skeleton-chart__bar" style={{ height }} />
      ))}
    </div>
  );
}

export function WorkspaceSkeleton({
  variant = 'dashboard',
}: {
  variant?: Tab | 'collection' | 'default';
}) {
  return (
    <div className="ro-ws-skeleton" role="status" aria-busy="true" aria-label="Loading workspace">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2 flex-1 max-w-md">
          <Skeleton className="ro-skeleton--title" width="46%" height={26} />
          <Skeleton className="ro-skeleton--line" width="72%" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="ro-skeleton--pill" width={92} height={34} />
          <Skeleton className="ro-skeleton--pill" width={92} height={34} />
        </div>
      </div>

      {variant === 'dashboard' && (
        <>
          <SkeletonCard rows={3} />
          <div className="ro-skeleton-grid">
            <SkeletonCard rows={3} />
            <SkeletonCard rows={3} />
            <SkeletonCard rows={3} />
          </div>
        </>
      )}

      {(variant === 'accounts' || variant === 'loot' || variant === 'social') && (
        <div className="ro-ws-skeleton__split">
          <div className="ro-skeleton-grid">
            <SkeletonCard rows={2} />
            <SkeletonCard rows={2} />
            <SkeletonCard rows={2} />
            <SkeletonCard rows={2} />
          </div>
          <SkeletonCard rows={5} />
        </div>
      )}

      {(variant === 'history' || variant === 'progress') && (
        <>
          <SkeletonKpiStrip count={4} />
          <SkeletonChart />
          <SkeletonRowList count={5} />
        </>
      )}

      {variant === 'skins' || variant === 'collection' ? (
        <div className="ro-skeleton-grid">
          {Array.from({ length: 8 }).map((_, index) => (
            <SkeletonCard key={index} rows={2} />
          ))}
        </div>
      ) : null}

      {variant !== 'dashboard' &&
        variant !== 'accounts' &&
        variant !== 'loot' &&
        variant !== 'social' &&
        variant !== 'history' &&
        variant !== 'progress' &&
        variant !== 'skins' &&
        variant !== 'collection' && (
          <>
            <SkeletonKpiStrip count={3} />
            <div className="ro-skeleton-grid">
              <SkeletonCard rows={4} />
              <SkeletonCard rows={4} />
            </div>
          </>
        )}
    </div>
  );
}

export function AsyncStateView({
  state,
  skeleton,
  offlinePanel,
  permissionPanel,
  unconfiguredPanel,
  errorPanel,
  emptyPanel,
  noResultsPanel,
  refreshLabel,
  onRetry,
  className = '',
  children,
}: {
  state: ResolvedUIState;
  skeleton: ReactNode;
  offlinePanel?: ReactNode;
  permissionPanel?: ReactNode;
  unconfiguredPanel?: ReactNode;
  errorPanel?: ReactNode;
  emptyPanel?: ReactNode;
  noResultsPanel?: ReactNode;
  refreshLabel?: string;
  onRetry?: () => void;
  className?: string;
  children: ReactNode;
}) {
  if (state.primary === 'loading') {
    return (
      <div className={className} role="status" aria-busy="true" aria-live="polite">
        {skeleton}
      </div>
    );
  }
  if (state.primary === 'offline' && offlinePanel) return <>{offlinePanel}</>;
  if (state.primary === 'permission' && permissionPanel) return <>{permissionPanel}</>;
  if (state.primary === 'unconfigured' && unconfiguredPanel) return <>{unconfiguredPanel}</>;
  if (state.primary === 'error' && errorPanel) return <>{errorPanel}</>;
  if (state.primary === 'no-results' && noResultsPanel) return <>{noResultsPanel}</>;
  if (state.primary === 'empty' && emptyPanel) return <>{emptyPanel}</>;

  return (
    <div className={`space-y-3 ${className}`.trim()} aria-busy={state.isRefreshing}>
      {(state.isRefreshing || state.partialError || state.isOfflineStale) && (
        <RefreshIndicator
          refreshing={state.isRefreshing}
          label={refreshLabel}
          error={
            state.partialError
              ? state.partialError
              : state.isOfflineStale
                ? 'Showing cached data while League Client is offline.'
                : null
          }
          onRetry={onRetry}
        />
      )}
      {children}
    </div>
  );
}
