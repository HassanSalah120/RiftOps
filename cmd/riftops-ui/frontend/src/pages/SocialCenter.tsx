import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Info,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  actOnLCUFriendRequest,
  clearReviewedOperationReceipts,
  fetchLCUChatPrivacy,
  fetchLCUSocial,
  fetchReviewedOperationReceipts,
  inviteLCUFriends,
  launchLCUSpectator,
  peekCachedJSON,
  previewReviewedOperation,
  scoutProgressMastery,
  updateLCUChatMutes,
  type ReviewedOperationReceipt,
  type SocialSnapshot,
} from '../api';
import { ActionFeedback, StatusBadge, type FeedbackState } from '../components/DesignPrimitives';
import ConfirmModal from '../components/ConfirmModal';
import GlassSelect from '../components/GlassSelect';
import PageHeader from '../components/PageHeader';
import ReviewOperationModal, { type ReviewOperationData } from '../components/ReviewOperationModal';
import {
  DisabledHint,
  RefreshIndicator,
  SkeletonCard,
  SkeletonRowList,
  StateBanner,
  StatePanel,
} from '../components/StatePrimitives';
import FriendCard from '../components/social/FriendCard';
import FriendInspectorRail, { type RailTab } from '../components/social/FriendInspectorRail';
import LeagueGameIcon from '../components/social/LeagueGameIcon';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { useLocale } from '../context/localeContext';
import { usePolling } from '../hooks/usePolling';
import { errorMessage, isAbortError } from '../lib/errors';
import { loadLeagueCatalog, type ChampionCatalog } from '../lib/leagueCatalog';
import { runReviewedOperation } from '../lib/reviewedOperation';
import {
  collectLobbyIDs,
  filterAndSortFriends,
  friendKey,
  friendName,
  groupFriends,
  isFriendInGame,
  isFriendOnline,
  normalizeFriend,
  parseMasteryScout,
  partitionSocialWarnings,
  records,
  type Friend,
  type FriendFilterMode,
  type FriendGroupBy,
  type FriendMasteryScout,
  type FriendRequest,
  type FriendViewMode,
  type ProfileProvider,
} from '../lib/socialFriends';
import { formatRelativeAge, resolveUIState } from '../lib/uiState';
import type { ConfirmAction } from '../types';
import '../styles/socialHub.css';

const EMPTY_CONFIRM: ConfirmAction = {
  open: false,
  title: '',
  message: '',
  actionLabel: 'Confirm',
  danger: false,
  onConfirm: () => {},
};

const FAVORITES_KEY = 'riftops.favoriteFriends';
const VIEW_MODE_KEY = 'riftops.social.view';
const PROVIDER_KEY = 'riftops.social.provider';

function readStoredSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function readStoredViewMode(): FriendViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function readStoredProvider(): ProfileProvider {
  try {
    const val = localStorage.getItem(PROVIDER_KEY);
    if (val === 'u.gg' || val === 'poro' || val === 'aramgg') return val;
  } catch {
    // localStorage is optional
  }
  return 'opgg';
}

export default function SocialCenter({ remoteClient = false }: { remoteClient?: boolean }) {
  const { t } = useLocale();
  const { connected, pollInterval, streamerMode } = useLCUConnection();
  const initialCached = useMemo(() => peekCachedJSON<SocialSnapshot>('/api/lcu/social')?.value ?? null, []);

  const [snapshot, setSnapshot] = useState<SocialSnapshot | null>(initialCached);
  const [receipts, setReceipts] = useState<ReviewedOperationReceipt[]>([]);
  const [loading, setLoading] = useState(!initialCached);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FriendFilterMode>('all');
  const [groupBy, setGroupBy] = useState<FriendGroupBy>('smart');
  const [viewMode, setViewMode] = useState<FriendViewMode>(readStoredViewMode);
  const [provider, setProvider] = useState<ProfileProvider>(readStoredProvider);
  const [railTab, setRailTab] = useState<RailTab>('details');
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [showCapabilityNotes, setShowCapabilityNotes] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [selectedRequests, setSelectedRequests] = useState<Set<string>>(() => new Set());
  const [favorites, setFavorites] = useState<Set<string>>(() => readStoredSet(FAVORITES_KEY));
  const [mutedPuuids, setMutedPuuids] = useState<Set<string>>(() => new Set());
  const [masteryScouts, setMasteryScouts] = useState<Record<string, FriendMasteryScout>>({});
  const [champions, setChampions] = useState<ChampionCatalog>({});
  const [copiedFriendId, setCopiedFriendId] = useState<string | null>(null);

  const [confirm, setConfirm] = useState<ConfirmAction>(EMPTY_CONFIRM);
  const [reviewOp, setReviewOp] = useState<ReviewOperationData | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const hasSnapshotRef = useRef(Boolean(initialCached));
  const abortRef = useRef<AbortController | null>(null);

  const loadSocial = useCallback(async (force = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (!hasSnapshotRef.current) setLoading(true);
    try {
      const [nextSnapshot, nextReceipts] = await Promise.all([
        fetchLCUSocial(controller.signal, force),
        remoteClient ? Promise.resolve([] as ReviewedOperationReceipt[]) : fetchReviewedOperationReceipts().catch(() => []),
      ]);
      if (controller.signal.aborted) return;
      hasSnapshotRef.current = true;
      setSnapshot(nextSnapshot);
      setReceipts(nextReceipts);
      setError('');
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setError(errorMessage(err, 'League social data is unavailable'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setNow(Date.now());
      }
    }
  }, [remoteClient]);

  useEffect(() => {
    void loadSocial(false);
    return () => abortRef.current?.abort();
  }, [loadSocial]);

  useEffect(() => {
    if (remoteClient || !connected || !snapshot?.chatConnected) return;
    let active = true;
    void fetchLCUChatPrivacy()
      .then((privacy) => {
        if (!active) return;
        setMutedPuuids(new Set(privacy.mutes.filter((entry) => entry.playerMuted).map((entry) => entry.puuid)));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [connected, remoteClient, snapshot?.chatConnected]);

  useEffect(() => {
    let active = true;
    void loadLeagueCatalog()
      .then((catalog) => {
        if (active) setChampions(catalog.champions);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  usePolling(() => loadSocial(true), Math.max(pollInterval * 2, 12_000), connected);

  const friends = useMemo(() => records(snapshot?.friends).map(normalizeFriend), [snapshot?.friends]);
  const requests = useMemo(() => records(snapshot?.friendRequests) as FriendRequest[], [snapshot?.friendRequests]);
  const lobbyIDs = useMemo(() => collectLobbyIDs(snapshot?.lobby), [snapshot?.lobby]);
  const groupNames = useMemo(() => {
    const map = new Map<number, string>();
    for (const group of records(snapshot?.friendGroups)) {
      const id = Number(group.id);
      if (id && typeof group.name === 'string' && group.name.trim()) {
        map.set(id, group.name.trim());
      }
    }
    return map;
  }, [snapshot?.friendGroups]);

  const { requestsWarning, capabilityWarnings } = useMemo(
    () => partitionSocialWarnings(snapshot?.warnings),
    [snapshot?.warnings],
  );

  const getFriendName = useCallback((friend: Friend) => friendName(friend, streamerMode), [streamerMode]);

  const onlineCount = useMemo(() => friends.filter(isFriendOnline).length, [friends]);
  const inGameCount = useMemo(() => friends.filter(isFriendInGame).length, [friends]);

  const filtered = useMemo(
    () =>
      filterAndSortFriends(friends, {
        filter,
        query,
        favorites,
        selected,
        getName: getFriendName,
      }),
    [favorites, filter, friends, getFriendName, query, selected],
  );

  const grouped = useMemo(
    () => groupFriends(filtered, groupBy, groupNames),
    [filtered, groupBy, groupNames],
  );

  const inspectedFriend = useMemo(() => {
    if (inspectedId) {
      const matched = friends.find((friend) => friendKey(friend) === inspectedId);
      if (matched) return matched;
    }
    return filtered[0] || friends[0] || null;
  }, [filtered, friends, inspectedId]);

  const hasData = friends.length > 0 || requests.length > 0;
  const hasActiveFilters = filter !== 'all' || query.trim().length > 0;
  const uiState = resolveUIState({
    hasData: filter === 'all' && !query.trim() ? hasData : filtered.length > 0,
    loading: loading && !hasSnapshotRef.current ? true : busy === 'refresh',
    error,
    offline: !connected && !hasSnapshotRef.current,
    hasActiveFilters,
    totalCount: friends.length,
  });

  const handleViewModeChange = (mode: FriendViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // localStorage is optional
    }
  };

  const handleProviderChange = (next: ProfileProvider) => {
    setProvider(next);
    try {
      localStorage.setItem(PROVIDER_KEY, next);
    } catch {
      // localStorage is optional
    }
  };

  const toggleFavorite = (friend: Friend) => {
    const id = friendKey(friend);
    const next = new Set(favorites);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setFavorites(next);
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify([...next]));
    } catch {
      // localStorage is optional
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleRequestSelect = (id: string) => {
    setSelectedRequests((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroupCollapsed = (groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const runAction = async (
    label: string,
    workingText: string,
    fn: () => Promise<string | void>,
    refreshAfter = true,
  ) => {
    setBusy(label);
    setFeedback({ tone: 'working', message: workingText });
    try {
      const successText = await fn();
      if (refreshAfter) {
        await loadSocial(true);
      }
      setFeedback({ tone: 'success', message: successText || 'Done.' });
    } catch (err) {
      setFeedback({ tone: 'error', message: errorMessage(err, 'Social action failed') });
    } finally {
      setBusy('');
    }
  };

  const handleInviteFriend = (friend: Friend) => {
    const inviteId = friend.summonerId || friend.id;
    if (!inviteId) return;
    void runAction('invite', `Inviting ${getFriendName(friend)} to lobby…`, async () => {
      const res = await inviteLCUFriends([inviteId]);
      return `Sent ${res.invited} lobby invitation${res.invited === 1 ? '' : 's'}.`;
    });
  };

  const handleInviteSelected = () => {
    const ids = [...selected]
      .map((id) => {
        const friend = friends.find((entry) => friendKey(entry) === id);
        return friend?.summonerId || friend?.id || id;
      })
      .filter(Boolean);
    if (ids.length === 0) return;
    void runAction('invite-selected', `Sending ${ids.length} lobby invitation${ids.length === 1 ? '' : 's'}…`, async () => {
      const res = await inviteLCUFriends(ids);
      setSelected(new Set());
      return `Sent ${res.invited} lobby invitation${res.invited === 1 ? '' : 's'}.`;
    });
  };

  const openReviewedRemove = (targetFriends: Friend[]) => {
    const ids = targetFriends.map((friend) => friend.id || friend.summonerId || '').filter(Boolean);
    if (ids.length === 0) return;
    const labels = targetFriends.map((friend) => getFriendName(friend));
    setConfirm({
      open: true,
      title: `Remove ${ids.length} friend${ids.length === 1 ? '' : 's'}?`,
      message: 'This removes the selected Riot friends after a confirmation step in the review dialog.',
      actionLabel: 'Continue to Review',
      danger: true,
      onConfirm: () => {
        setConfirm(EMPTY_CONFIRM);
        void runAction(
          'preview-remove',
          'Preparing reviewed removal…',
          async () => {
            const preview = await previewReviewedOperation('friend-remove', ids);
            setReviewOp({
              previewId: preview.id,
              kind: 'friend-remove',
              title: 'Confirm Friend Removal',
              description: `Type ${preview.confirmation} below to permanently remove ${ids.length} friend${ids.length === 1 ? '' : 's'} from your Riot friends list.`,
              confirmation: preview.confirmation,
              targetCount: preview.targetIds.length,
              targetLabels: labels,
              danger: true,
            });
            return 'Review prepared.';
          },
          false,
        );
      },
    });
  };

  const handleRemoveSelected = () => {
    const targetFriends = friends.filter((friend) => selected.has(friendKey(friend)));
    openReviewedRemove(targetFriends);
  };

  const handleBatchRequests = (kind: 'request-accept' | 'request-decline') => {
    const ids = [...selectedRequests];
    if (ids.length === 0) return;
    const verb = kind === 'request-accept' ? 'Accept' : 'Decline';
    void runAction(
      'preview-requests',
      `Preparing ${verb.toLowerCase()} batch…`,
      async () => {
        const preview = await previewReviewedOperation(kind, ids);
        setReviewOp({
          previewId: preview.id,
          kind,
          title: `${verb} ${preview.targetIds.length} Friend Request${preview.targetIds.length === 1 ? '' : 's'}`,
          description: `Review and confirm to ${verb.toLowerCase()} all selected friend requests.`,
          confirmation: preview.confirmation,
          targetCount: preview.targetIds.length,
          targetLabels: preview.targetIds,
          danger: kind === 'request-decline',
        });
        return 'Review prepared.';
      },
      false,
    );
  };

  const handleExecuteReviewed = async (previewId: string, confirmationText: string) => {
    setBusy('execute-review');
    setFeedback({ tone: 'working', message: 'Applying reviewed social action…' });
    try {
      const result = await runReviewedOperation(previewId, confirmationText);
      const completed = result.results.filter((entry) => entry.status === 'succeeded').length;
      const failed = result.results.filter((entry) => entry.status === 'failed').length;
      setSelected(new Set());
      setSelectedRequests(new Set());
      await loadSocial(true);
      setFeedback({
        tone: failed > 0 ? 'info' : 'success',
        message: `Completed: ${completed} succeeded${failed > 0 ? `, ${failed} failed` : ''}.`,
      });
    } finally {
      setBusy('');
    }
  };

  const handleCopyRiotId = async (friend: Friend, displayName: string) => {
    const key = friendKey(friend);
    try {
      await navigator.clipboard.writeText(displayName);
      setCopiedFriendId(key);
      window.setTimeout(() => setCopiedFriendId((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      setFeedback({ tone: 'error', message: 'Clipboard access was denied by the browser.' });
    }
  };

  const handleToggleMute = (friend: Friend) => {
    if (!friend.puuid) return;
    const nextMuted = !mutedPuuids.has(friend.puuid);
    void runAction(
      'mute',
      `${nextMuted ? 'Muting' : 'Unmuting'} ${getFriendName(friend)}…`,
      async () => {
        await updateLCUChatMutes([friend.puuid!], nextMuted);
        setMutedPuuids((prev) => {
          const updated = new Set(prev);
          if (nextMuted) updated.add(friend.puuid!);
          else updated.delete(friend.puuid!);
          return updated;
        });
        return `${getFriendName(friend)} ${nextMuted ? 'muted' : 'unmuted'}.`;
      },
      false,
    );
  };

  const handleSpectate = (friend: Friend) => {
    if (!friend.puuid) return;
    void runAction(
      'spectate',
      `Launching spectator for ${getFriendName(friend)}…`,
      async () => {
        const res = await launchLCUSpectator(friend.puuid!);
        if (!res.launched) {
          throw new Error(res.reason || 'Friend is not currently in a spectatable live match.');
        }
        return `Spectator launched${res.queueType ? ` (${res.queueType})` : ''}.`;
      },
      false,
    );
  };

  const handleScoutMastery = (friend: Friend) => {
    if (!friend.puuid) return;
    void runAction(
      'mastery',
      `Scouting champion mastery for ${getFriendName(friend)}…`,
      async () => {
        const rows = await scoutProgressMastery([friend.puuid!]);
        const scout = parseMasteryScout(rows?.[0]);
        setMasteryScouts((prev) => ({ ...prev, [friend.puuid!]: scout }));
        return `${getFriendName(friend)}: ${scout.totalScore.toLocaleString()} total mastery score.`;
      },
      false,
    );
  };

  const handleClearHistory = () => {
    setConfirm({
      open: true,
      title: 'Clear review history?',
      message: 'This clears stored social review receipts from your local history.',
      actionLabel: 'Clear history',
      danger: false,
      onConfirm: () => {
        setConfirm(EMPTY_CONFIRM);
        void runAction('clear-history', 'Clearing review history…', async () => {
          await clearReviewedOperationReceipts();
          setReceipts([]);
          return 'Review history cleared.';
        });
      },
    });
  };

  const updatedLabel = useMemo(() => {
    if (!snapshot?.fetchedAt) return '';
    const parsed = Date.parse(snapshot.fetchedAt);
    return Number.isFinite(parsed) ? formatRelativeAge(parsed, now) : '';
  }, [now, snapshot?.fetchedAt]);

  const filterButtons: Array<{ id: FriendFilterMode; label: string; count: number; show?: boolean }> = [
    { id: 'all', label: t('social.all'), count: friends.length },
    { id: 'online', label: t('social.online'), count: onlineCount },
    { id: 'in-game', label: 'In Game', count: inGameCount },
    { id: 'favorites', label: t('social.favorites'), count: favorites.size },
    { id: 'selected', label: 'Selected', count: selected.size, show: selected.size > 0 },
  ];

  const isRefreshing = busy === 'refresh';

  return (
    <div className="social-hub">
      <PageHeader
        variant="workspace"
        icon={Users}
        eyebrow="Social"
        title={t('social.title')}
        description={t('social.description')}
        meta={
          <>
            <StatusBadge
              tone={snapshot?.chatConnected === false ? 'warning' : onlineCount > 0 ? 'live' : 'neutral'}
              pulse={snapshot?.chatConnected !== false && onlineCount > 0}
            >
              {snapshot?.chatConnected === false ? 'Chat syncing' : `${onlineCount} online`}
            </StatusBadge>
            {inGameCount > 0 && <StatusBadge tone="gold">{inGameCount} in game</StatusBadge>}
            {updatedLabel && <span className="text-[11px] text-[#798499] hidden sm:inline">{updatedLabel}</span>}
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRailTab('inbox')}
              className={`ro-hex-btn h-8.5 px-3 text-xs ${railTab === 'inbox' ? 'border-cyan-400/35 text-white' : ''}`}
            >
              <LeagueGameIcon kind="inbox" size={15} tone="gold" />
              <span>Inbox</span>
              {(requests.length > 0 || requestsWarning) && (
                <span className="px-1.5 py-0.5 rounded bg-cyan-500/18 text-cyan-200 text-[10px] font-bold">
                  {requests.length > 0 ? requests.length : '!'}
                </span>
              )}
            </button>
            <button
              type="button"
              disabled={isRefreshing}
              aria-busy={isRefreshing}
              onClick={() => void runAction('refresh', 'Refreshing social snapshot…', () => loadSocial(true))}
              className="ro-hex-btn h-8.5 px-3 text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-300 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{isRefreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>
        }
      />

      {/* Single streamlined toolbar directly above the Master-Detail grid */}
      {(uiState.primary !== 'offline' || railTab === 'inbox') && (
      <div className="social-hub__toolbar">
        <div className="social-hub__filters" role="tablist" aria-label="Friend filter">
          {filterButtons
            .filter((item) => item.show ?? true)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                onClick={() => setFilter(item.id)}
                className={`social-hub__filter-pill ${filter === item.id ? 'is-active' : ''}`}
              >
                <span>{item.label}</span>
                <b>{item.count}</b>
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[260px]">
          <label className="ro-toolbar-search flex-1 max-w-xs min-w-[190px]">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('social.search')}
              aria-label="Search friends or Riot ID"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="text-[#9ba6b8] hover:text-slate-50 p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </label>

          <GlassSelect
            value={groupBy}
            onChange={(val) => setGroupBy(val as FriendGroupBy)}
            ariaLabel="Group friends by"
            menuTitle="Group friend roster"
            searchable={false}
            minMenuWidth={248}
            options={[
              {
                value: 'smart',
                label: 'Smart Status',
                description: 'In-game, online & offline',
                accentColor: '#22d3ee',
                icon: <LeagueGameIcon kind="mastery" size={14} tone="gold" />,
              },
              {
                value: 'folder',
                label: 'Friend Folders',
                description: 'League client friend groups',
                accentColor: '#67e8f9',
                icon: <Users className="w-3.5 h-3.5 text-cyan-300" />,
              },
              {
                value: 'availability',
                label: 'Availability',
                description: 'Chat, Away, Mobile, Offline',
                accentColor: '#22d3ee',
                icon: <LeagueGameIcon kind="inspector" size={14} tone="cyan" />,
              },
              {
                value: 'mode',
                label: 'Queue / Mode',
                description: 'Ranked, ARAM, Arena, TFT',
                accentColor: '#9ba6b8',
                icon: <LeagueGameIcon kind="spectate" size={14} tone="steel" />,
              },
            ]}
          />

          <div
            className="inline-flex h-[34px] items-center rounded-lg border border-white/10 bg-white/[0.04] p-0.5 gap-0.5"
            role="group"
            aria-label="Friends view layout"
          >
            <button
              type="button"
              onClick={() => handleViewModeChange('grid')}
              aria-pressed={viewMode === 'grid'}
              aria-label="Grid cards view"
              title="Grid cards"
              className={`h-7 w-7.5 rounded-md grid place-items-center transition cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                  : 'text-[#9ba6b8] hover:text-slate-50'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleViewModeChange('list')}
              aria-pressed={viewMode === 'list'}
              aria-label="Compact list view"
              title="Compact list"
              className={`h-7 w-7.5 rounded-md grid place-items-center transition cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                  : 'text-[#9ba6b8] hover:text-slate-50'
              }`}
            >
              <List className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {capabilityWarnings.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCapabilityNotes((prev) => !prev)}
              aria-expanded={showCapabilityNotes}
              title={capabilityWarnings.join('\n')}
              className="ro-hex-btn h-[34px] px-2.5 text-[11.5px]"
            >
              <Info className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
              <span>{capabilityWarnings.length} notice{capabilityWarnings.length === 1 ? '' : 's'}</span>
            </button>
          )}
        </div>
      </div>
      )}

      {showCapabilityNotes && capabilityWarnings.length > 0 && (
        <StateBanner
          kind="info"
          compact
          title="Partial client capabilities"
          message={capabilityWarnings.join(' · ')}
          actionLabel="Dismiss"
          onAction={() => setShowCapabilityNotes(false)}
        />
      )}

      <ActionFeedback state={feedback} />

      {(uiState.isRefreshing || uiState.partialError || uiState.isOfflineStale) && hasData && (
        <RefreshIndicator
          refreshing={uiState.isRefreshing}
          label="Syncing League friends…"
          error={
            uiState.partialError
              ? uiState.partialError
              : uiState.isOfflineStale
                ? 'Showing cached friends while League Client is offline.'
                : null
          }
          onRetry={() => void loadSocial(true)}
        />
      )}

      {/* Master-Detail Two-Column Split — collapsed to centered Frosted Status Card when roster is empty/offline */}
      {(uiState.primary === 'offline' || uiState.primary === 'error' || uiState.primary === 'empty') && railTab !== 'inbox' ? (
        <section className="ro-standby ro-glass-panel max-w-4xl mx-auto my-4" aria-label="Friends connection status">
          <div className="ro-standby__hero">
            <div className="ro-standby__lead ro-standby__copy">
              <div className="ro-standby__pill">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    snapshot?.chatConnected ? 'bg-emerald-400' : 'bg-cyan-400'
                  }`}
                />
                {uiState.primary === 'offline'
                  ? 'League Client Offline'
                  : snapshot?.chatConnected === false
                    ? 'League Chat Disconnected'
                    : 'Chat Connected'}
              </div>
              <h2 className="text-xl font-semibold tracking-tight text-slate-50">
                {uiState.primary === 'offline'
                  ? t('social.offline')
                  : uiState.primary === 'error'
                    ? 'Could Not Load Friends'
                    : snapshot?.chatConnected === false
                      ? 'League Chat Disconnected'
                      : 'No Friends Online'}
              </h2>
              <p className="max-w-md">
                {uiState.primary === 'offline'
                  ? 'Open the League Client on desktop to view live friend presence, pending requests, and lobby invites.'
                  : uiState.primary === 'error'
                    ? (error || 'The local League chat service did not respond.')
                    : snapshot?.chatConnected === false
                      ? 'League chat service is currently disconnected or reconnecting. Your roster and pending requests will populate once chat is ready.'
                      : 'No friends are currently appearing in your Riot friends list. Refresh after chat finishes syncing or check pending invites.'}
              </p>
            </div>

            <div className="ro-standby__actions">
              <button
                type="button"
                disabled={isRefreshing}
                onClick={() => void runAction('refresh', 'Refreshing social snapshot…', () => loadSocial(true))}
                className="ro-btn-primary h-9 px-4 text-xs cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{isRefreshing ? 'Refreshing…' : 'Refresh Friends'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRailTab('inbox')}
                className="ro-btn-secondary h-9 px-4 text-xs cursor-pointer"
              >
                <span>Check Invites{requests.length > 0 ? ` (${requests.length})` : ''}</span>
              </button>
            </div>
          </div>

          <div className="ro-standby__highlights">
            <div className="ro-standby__highlight">
              <span className="ro-standby__highlight-icon" aria-hidden="true"><Users /></span>
              <div className="min-w-0">
                <strong>Live Friend Presence</strong>
                <p>See online status icons, status notes, and Solo/Flex ranks at a glance.</p>
              </div>
            </div>
            <div className="ro-standby__highlight">
              <span className="ro-standby__highlight-icon" aria-hidden="true"><LayoutGrid /></span>
              <div className="min-w-0">
                <strong>In-Game Activity Strip</strong>
                <p>Track active champions, queues, and live match durations automatically.</p>
              </div>
            </div>
            <div className="ro-standby__highlight">
              <span className="ro-standby__highlight-icon" aria-hidden="true"><Info /></span>
              <div className="min-w-0">
                <strong>Invites &amp; Lobby Sync</strong>
                <p>Review friend requests and jump into open squad invitations safely.</p>
              </div>
            </div>
          </div>
        </section>
      ) : (
      <div className="social-hub__layout">
        <section className="social-hub__directory" aria-label="Friends directory">
          {uiState.primary === 'loading' ? (
            viewMode === 'list' ? (
              <SkeletonRowList count={6} />
            ) : (
              <div className="social-hub__grid">
                {Array.from({ length: 6 }).map((_, index) => (
                  <SkeletonCard key={index} rows={2} />
                ))}
              </div>
            )
          ) : uiState.primary === 'offline' ? (
            <StatePanel
              kind="offline"
              icon={WifiOff}
              title={t('social.offline')}
              description="Open the League Client on desktop to view live friend status, pending requests, and lobby invites."
              action={
                <button type="button" onClick={() => void loadSocial(true)} className="ro-btn-primary text-xs px-3.5 py-2">
                  Retry connection
                </button>
              }
            />
          ) : uiState.primary === 'error' ? (
            <StatePanel
              kind="error"
              title="Could not load friends"
              description={error || 'The local League chat service did not respond.'}
              action={
                <button type="button" onClick={() => void loadSocial(true)} className="ro-btn-primary text-xs px-3.5 py-2">
                  Retry
                </button>
              }
            />
          ) : uiState.primary === 'no-results' ? (
            <StatePanel
              kind="no-results"
              title="No matching friends"
              description={query ? `No friends matched "${query}" in this filter.` : t('social.empty')}
              action={
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                  className="ro-btn-primary text-xs px-3.5 py-2"
                >
                  Clear filters
                </button>
              }
            />
          ) : uiState.primary === 'empty' ? (
            <StatePanel
              kind="empty"
              title="No friends found"
              description="Your League friends list returned empty. Refresh after League chat finishes connecting."
              action={
                <button type="button" onClick={() => void loadSocial(true)} className="ro-btn-primary text-xs px-3.5 py-2">
                  Refresh
                </button>
              }
            />
          ) : (
            grouped.map((group) => {
              const collapsed = collapsedGroups.has(group.key);
              const Chevron = collapsed ? ChevronRight : ChevronDown;
              return (
                <div key={group.key} className="social-hub__group">
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(group.key)}
                    aria-expanded={!collapsed}
                    className="social-hub__group-toggle"
                  >
                    <span className="social-hub__group-title">
                      <Chevron className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                      <span>{group.label}</span>
                    </span>
                    <span className="social-hub__group-meta">
                      <span>{group.items.length}</span>
                    </span>
                  </button>

                  {!collapsed && (
                    <div className={viewMode === 'list' ? 'social-hub__list' : 'social-hub__grid'}>
                      {group.items.map((friend) => {
                        const key = friendKey(friend);
                        const inLobby = lobbyIDs.has(friend.summonerId || '') || lobbyIDs.has(friend.puuid || '');
                        const folderName = friend.groupId ? groupNames.get(friend.groupId) : undefined;
                        return (
                          <FriendCard
                            key={key}
                            friend={friend}
                            viewMode={viewMode}
                            streamerMode={streamerMode}
                            isSelected={selected.has(key)}
                            isInspected={inspectedFriend ? friendKey(inspectedFriend) === key && railTab === 'details' : false}
                            isFavorite={favorites.has(key)}
                            inLobby={inLobby}
                            folderName={folderName}
                            masteryScore={friend.puuid ? masteryScouts[friend.puuid]?.totalScore : undefined}
                            champions={champions}
                            isMuted={friend.puuid ? mutedPuuids.has(friend.puuid) : false}
                            busy={busy !== ''}
                            now={now}
                            onInspect={() => {
                              setInspectedId(key);
                              setRailTab('details');
                            }}
                            onToggleSelect={() => toggleSelect(key)}
                            onToggleFavorite={() => toggleFavorite(friend)}
                            onInvite={() => handleInviteFriend(friend)}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>

        <FriendInspectorRail
          railTab={railTab}
          onRailTabChange={setRailTab}
          inspectedFriend={inspectedFriend}
          clientRegion={snapshot?.clientRegion}
          streamerMode={streamerMode}
          remoteClient={remoteClient}
          busy={busy}
          now={now}
          copiedFriendId={copiedFriendId}
          favorites={favorites}
          mutedPuuids={mutedPuuids}
          masteryScouts={masteryScouts}
          champions={champions}
          groupNames={groupNames}
          provider={provider}
          onProviderChange={handleProviderChange}
          onCopyRiotId={(friend, displayName) => void handleCopyRiotId(friend, displayName)}
          onToggleFavorite={toggleFavorite}
          onInvite={handleInviteFriend}
          onSpectate={handleSpectate}
          onScoutMastery={handleScoutMastery}
          onToggleMute={handleToggleMute}
          onRemoveSingle={(friend) => openReviewedRemove([friend])}
          loading={loading}
          hasSnapshot={Boolean(snapshot)}
          requests={requests}
          requestsWarning={requestsWarning}
          selectedRequests={selectedRequests}
          onToggleRequestSelect={toggleRequestSelect}
          onAcceptRequest={(id) =>
            void runAction('request', 'Accepting friend request…', async () => {
              await actOnLCUFriendRequest(id, 'accept');
              return 'Friend request accepted.';
            })
          }
          onDeclineRequest={(id) =>
            void runAction('request', 'Declining friend request…', async () => {
              await actOnLCUFriendRequest(id, 'decline');
              return 'Friend request declined.';
            })
          }
          onBatchRequests={handleBatchRequests}
          receipts={receipts}
          onClearHistory={handleClearHistory}
          onRetry={() => void loadSocial(true)}
        />
      </div>
      )}

      {/* Contextual Sticky Selection Bar */}
      {selected.size > 0 && (
        <div className="social-hub__bulk-bar" role="region" aria-label="Selected friends batch actions">
          <div className="flex items-center gap-3">
            <strong className="text-xs font-bold text-cyan-200">
              {selected.size} friend{selected.size === 1 ? '' : 's'} selected
            </strong>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="text-xs text-[#9ba6b8] hover:text-slate-50 cursor-pointer"
            >
              Clear selection
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {remoteClient && selected.size > 1 && (
              <DisabledHint reason="Phone Companion allows inviting 1 friend at a time." />
            )}
            <button
              type="button"
              disabled={busy !== '' || (remoteClient && selected.size > 1)}
              onClick={handleInviteSelected}
              className="ro-hex-btn ro-hex-btn--primary h-8.5 px-3 text-xs"
            >
              <LeagueGameIcon kind="invite" size={15} tone="gold" />
              <span>{t('social.invite')} ({selected.size})</span>
            </button>

            {remoteClient ? (
              <DisabledHint reason="Removing friends requires desktop approval." />
            ) : (
              <button
                type="button"
                disabled={busy !== ''}
                onClick={handleRemoveSelected}
                className="ro-hex-btn ro-hex-btn--danger h-8.5 px-3 text-xs"
              >
                <LeagueGameIcon kind="remove" size={15} tone="crimson" />
                <span>{t('social.remove')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <ConfirmModal action={confirm} onClose={() => setConfirm(EMPTY_CONFIRM)} />
      <ReviewOperationModal
        operation={reviewOp}
        onClose={() => setReviewOp(null)}
        onConfirm={handleExecuteReviewed}
      />
    </div>
  );
}
