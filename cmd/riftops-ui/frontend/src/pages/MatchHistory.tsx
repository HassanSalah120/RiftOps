import { useState, useEffect, useCallback, useRef } from 'react';
import { fetchGameDataJSON, fetchLCUMatchHistory, fetchLCUGameDetail, fetchLCURuneCatalog, fetchLCUProfile, fetchRiotMatchIDs, fetchRiotMatch, fetchReplayStatus, peekCachedJSON, replayAction, type ReplayStatus } from '../api';
import { History, Loader2, RefreshCw, RotateCcw, Search, Swords, ChevronDown, ChevronUp, Shield, Eye, Flame, Download, Copy, Check, WifiOff, Clock3, Trophy, LayoutGrid, X } from 'lucide-react';
import PageHeader from '../components/PageHeader';
import ConfirmModal from '../components/ConfirmModal';
import GlassSelect from '../components/GlassSelect';
import { SafeImage } from '../components/DesignPrimitives';
import { OfflineStandby, RefreshIndicator, SkeletonKpiStrip, SkeletonRowList, StateBanner, StatePanel } from '../components/StatePrimitives';
import { RiotAssetImage } from '../components/riotAssets';
import { normalizeArenaMatch } from '../lib/arenaTelemetry';
import { formatKnownQueue } from '../lib/liveSession';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { errorMessage, friendlyErrorMessage } from '../lib/errors';
import { resolveUIState } from '../lib/uiState';
import type { ConfirmAction } from '../types';
import { ItemStrip, MatchDetails } from './matchHistory/MatchDetails';
import '../styles/matchHistory.css';
import {
  EMPTY_ASSETS,
  PERIODS,
  catalogueMap,
  isArenaMatch,
  matchDate,
  matchRows,
  normalizeRiotMatch,
  runeSelection,
  signedInParticipant,
  type MatchAssets,
  type MatchRecord,
} from './matchHistory/matchTypes';

export default function MatchHistory({ remoteClient = false }: { remoteClient?: boolean }) {
  const { connected, pageVisible, streamerMode } = useLCUConnection();
  const [loading, setLoading] = useState(() => !peekCachedJSON('/api/lcu/match-history?begin=0&end=50'));
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchRecord[]>(() => {
    const cached = peekCachedJSON<unknown>('/api/lcu/match-history?begin=0&end=50');
    return cached ? matchRows(cached.value) : [];
  });
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [gameDetails, setGameDetails] = useState<Record<number, MatchRecord>>({});
  const [detailErrors, setDetailErrors] = useState<Record<number, string>>({});
  const [loadingDetail, setLoadingDetail] = useState<number | null>(null);
  const [queueFilter, setQueueFilter] = useState<number | 'all'>(() => {
    try { return JSON.parse(localStorage.getItem('riftops.history.queue') || '"all"'); } catch { return 'all'; }
  });
  const [periodFilter, setPeriodFilter] = useState<string>(() => localStorage.getItem('riftops.history.period') || 'all');
  const [gameCount, setGameCount] = useState<number>(() => Number(localStorage.getItem('riftops.history.count') || 50));
  const [resultFilter, setResultFilter] = useState<'all' | 'win' | 'loss'>(() => {
    return (localStorage.getItem('riftops.history.result') as 'all' | 'win' | 'loss') || 'all';
  });
  const [champSearch, setChampSearch] = useState<string>('');
  const [density, setDensity] = useState<'comfortable' | 'compact'>(() => {
    return (localStorage.getItem('riftops.history.density') as 'comfortable' | 'compact') || 'comfortable';
  });
  const [championNames, setChampionNames] = useState<Record<number, string>>({});
  const [assets, setAssets] = useState<MatchAssets>(EMPTY_ASSETS);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [paginationError, setPaginationError] = useState('');
  const [dataSource, setDataSource] = useState<'LCU' | 'Riot API'>('LCU');
  const [accountPuuid, setAccountPuuid] = useState('');
  const [replayStatus, setReplayStatus] = useState<Record<number, ReplayStatus>>({});
  const [replayBusy, setReplayBusy] = useState<number | null>(null);
  const [confirmReplay, setConfirmReplay] = useState<ConfirmAction | null>(null);
  const [copiedGameId, setCopiedGameId] = useState<number | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string>('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, []);

  const loadData = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    setPaginationError('');
    try {
      const assetsPromise = Promise.all([
        fetchGameDataJSON<unknown[]>('/lol-game-data/assets/v1/champion-summary.json').catch(() => []),
        fetchGameDataJSON<unknown[]>('/lol-game-data/assets/v1/items.json').catch(() => []),
        fetchGameDataJSON<unknown[]>('/lol-game-data/assets/v1/summoner-spells.json').catch(() => []),
        fetchLCURuneCatalog().catch(() => ({ perks: [], styles: { styles: [] } })),
      ]);

      let data: unknown;
      try {
        const [historyData, profile] = await Promise.all([
          fetchLCUMatchHistory(0, 50, force),
          fetchLCUProfile().catch(() => null),
        ]);
        data = historyData;
        setDataSource('LCU');
        setAccountPuuid(profile?.summoner?.puuid || '');
      } catch (lcuError) {
        // Public Match-V5 is an explicit fallback for users who configured a
        // Riot API key. We reuse the currently connected PUUID when possible
        // and preserve the original LCU error if public auth is unavailable.
        try {
          const profile = await fetchLCUProfile();
          const region = localStorage.getItem('riftops.riot.region') || 'EUW';
          const ids = await fetchRiotMatchIDs(region, profile.summoner.puuid, 0, 20);
          const rawMatches = await Promise.all(ids.matchIds.map((id) => fetchRiotMatch(region, id).catch(() => null)));
          setAccountPuuid(profile.summoner.puuid || '');
          const normalized = rawMatches
            .filter((item): item is Record<string, unknown> => Boolean(item))
            .map((match) => normalizeRiotMatch(match as MatchRecord, profile.summoner.puuid))
            .filter((item): item is MatchRecord => Boolean(item));
          if (!normalized.length) throw lcuError;
          data = { games: { games: normalized } };
          setDataSource('Riot API');
        } catch {
          throw lcuError;
        }
      }
      const [champions, items, spells, runeCatalog] = await assetsPromise;
      if (Array.isArray(champions)) setChampionNames(Object.fromEntries(champions.map((rawChamp) => {
        const champion = (rawChamp && typeof rawChamp === 'object' ? rawChamp : {}) as Record<string, unknown>;
        return [Number(champion.id), String(champion.name || champion.alias || `Champion ${champion.id}`)];
      })));
      setAssets({ items: catalogueMap(items), spells: catalogueMap(spells), perks: catalogueMap(runeCatalog.perks), styles: catalogueMap(runeCatalog.styles.styles) });
      const rows = matchRows(data);
      setMatches(rows);
      setHasMore(rows.length === 50);
    } catch (err) {
      setError(friendlyErrorMessage(err, 'Failed to fetch match history — launch League first.').message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const appendPage = useCallback(async (loadAll = false) => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setPaginationError('');
    try {
      let begin = matches.length;
      let combined = [...matches];
      while (begin < 500) {
        const rows = matchRows(await fetchLCUMatchHistory(begin, begin + 50));
        const known = new Set(combined.map((match) => String(match.gameId ?? `${match.gameCreation}-${match.queueId}`)));
        for (const row of rows) {
          const key = String(row.gameId ?? `${row.gameCreation}-${row.queueId}`);
          if (!known.has(key)) { known.add(key); combined.push(row); }
        }
        begin += rows.length;
        if (rows.length < 50 || !loadAll) { setHasMore(rows.length === 50 && begin < 500); break; }
      }
      if (begin >= 500) setHasMore(false);
      setMatches(combined);
    } catch (reason) {
      setPaginationError(errorMessage(reason, 'Could not load more matches. Your existing history is still available.'));
    } finally { setLoadingMore(false); }
  }, [hasMore, loadingMore, matches]);

  useEffect(() => {
    try {
      localStorage.setItem('riftops.history.queue', JSON.stringify(queueFilter));
      localStorage.setItem('riftops.history.period', periodFilter);
      localStorage.setItem('riftops.history.count', String(gameCount));
      localStorage.setItem('riftops.history.result', resultFilter);
      localStorage.setItem('riftops.history.density', density);
    } catch { /* Optional preference. */ }
  }, [queueFilter, periodFilter, gameCount, resultFilter, density]);

  const handleExpand = useCallback(async (gameId: number, retry = false) => {
    if (expandedId === gameId && !retry) {
      setExpandedId(null);
      return;
    }
    setExpandedId(gameId);
    if (gameDetails[gameId]) return; // already fetched
    setLoadingDetail(gameId);
    setDetailErrors((current) => ({ ...current, [gameId]: "" }));
    try {
      let detail: Record<string, unknown> = await fetchLCUGameDetail(gameId);
      // Normalize: some LCU versions wrap response in a root key
      if (detail && !detail.participants && detail.gameId) {
        // already flat
      } else if (detail && !detail.participants) {
        // try common wrapper keys
        const gamesWrap = detail.games as { games?: Record<string, unknown>[] } | Record<string, unknown> | undefined;
        const firstNested = gamesWrap && typeof gamesWrap === 'object' && 'games' in gamesWrap && Array.isArray(gamesWrap.games) ? gamesWrap.games[0] : undefined;
        detail = firstNested ?? (detail.game as Record<string, unknown> | undefined) ?? (detail.games as Record<string, unknown> | undefined) ?? detail;
      }
      setGameDetails((prev) => ({ ...prev, [gameId]: detail }));
    } catch {
      setDetailErrors((current) => ({ ...current, [gameId]: "Full match details could not be loaded. Summary data is still available." }));
    } finally {
      setLoadingDetail(null);
    }
  }, [expandedId, gameDetails]);

  const executeReplayAction = async (gameId: number, action: 'download' | 'watch') => {
    setReplayBusy(gameId);
    try {
      await replayAction(gameId, action);
      const status = await fetchReplayStatus(gameId).catch(() => null);
      if (status) setReplayStatus((current) => ({ ...current, [gameId]: status }));
    } catch (reason) {
      setReplayStatus((current) => ({ ...current, [gameId]: { gameId, status: 'failed', error: errorMessage(reason, 'Replay action failed.') } }));
    } finally { setReplayBusy(null); }
  };

  const handleReplay = async (gameId: number, action?: 'download' | 'watch') => {
    if (!gameId) return;
    if (!action) {
      setReplayBusy(gameId);
      try {
        const status = await fetchReplayStatus(gameId);
        setReplayStatus((current) => ({ ...current, [gameId]: status }));
      } catch (reason) {
        setReplayStatus((current) => ({ ...current, [gameId]: { gameId, status: 'failed', error: errorMessage(reason, 'Replay action failed.') } }));
      } finally { setReplayBusy(null); }
      return;
    }
    if (action === 'watch' && remoteClient) {
      setConfirmReplay({
        open: true,
        title: 'Launch Match Replay?',
        message: `Open League replay for Game ID ${gameId} on your paired desktop client?`,
        actionLabel: 'Watch Replay',
        danger: false,
        onConfirm: async () => {
          setConfirmReplay(null);
          await executeReplayAction(gameId, 'watch');
        },
      });
      return;
    }
    await executeReplayAction(gameId, action);
  };

  const downloadingReplayIDs = Object.entries(replayStatus)
    .filter(([, value]) => value?.status === 'downloading')
    .map(([gameId]) => Number(gameId))
    .sort((left, right) => left - right);
  const downloadingReplayKey = downloadingReplayIDs.join(',');

  useEffect(() => {
    const downloading = downloadingReplayKey.split(',').filter(Boolean).map(Number);
    if (!pageVisible || downloading.length === 0) return undefined;
    const controller = new AbortController();
    const poll = () => downloading.forEach((gameId) => void fetchReplayStatus(gameId, controller.signal).then((status) => setReplayStatus((current) => ({ ...current, [gameId]: status }))).catch(() => undefined));
    const timer = window.setInterval(poll, 1000);
    poll();
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [pageVisible, downloadingReplayKey]);

  const copyGameID = async (gameId: number) => {
    setCopyFeedback('');
    try {
      await navigator.clipboard.writeText(String(gameId));
      setCopiedGameId(gameId);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedGameId(null), 1800);
    } catch {
      setCopyFeedback(`Clipboard unavailable. Game ID: ${gameId}`);
    }
  };

  // Robust timestamp parser for LCU games
  const getMatchTimestamp = (g: MatchRecord): number => {
    const raw = g.gameCreation ?? g.gameCreationDate ?? g.gameBeginDate ?? g.gameStartTime ?? g.gameStartTimestamp;
    if (raw == null || raw === '') return 0;
    if (typeof raw === 'number') {
      return raw > 0 && raw < 1_000_000_000_000 ? raw * 1000 : raw;
    }
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? 0 : parsed;
  };

  // Filter matches by queue, period, result, and champion search FIRST, then limit by gameCount
  const now = Date.now();
  const searchLower = champSearch.trim().toLowerCase();
  const filteredMatches = matches
    .filter((g) => {
      if (queueFilter !== 'all' && g.queueId !== queueFilter) return false;
      if (periodFilter !== 'all') {
        const period = PERIODS[periodFilter];
        const matchTime = getMatchTimestamp(g);
        if (period.ms && matchTime && matchTime < now - period.ms) return false;
      }
      const participant = signedInParticipant(g, accountPuuid) || {};
      const stats = participant.stats || g.stats || {};
      const isWin = Boolean(stats.win || stats.winner);
      if (resultFilter === 'win' && !isWin) return false;
      if (resultFilter === 'loss' && isWin) return false;
      if (searchLower) {
        const champId = participant.championId || g.championId || 0;
        const champName = participant.championName || g.championName || championNames[champId] || '';
        if (!champName.toLowerCase().includes(searchLower)) return false;
      }
      return true;
    })
    .slice(0, gameCount);

  // Calculate summary stats & streak
  let wins = 0;
  let totalKills = 0;
  let totalDeaths = 0;
  let totalAssists = 0;
  let totalDmg = 0;
  let totalCs = 0;
  let totalGold = 0;
  let totalVis = 0;
  let damageGames = 0;
  let goldGames = 0;
  let visionGames = 0;
  let streak = 0;
  let streakDirection = 0;
  let streakEnded = false;
  const champStats = new Map<number, { champId: number; name: string; games: number; wins: number; k: number; d: number; a: number }>();

  filteredMatches.forEach((m) => {
    const p = signedInParticipant(m, accountPuuid) || {};
    const s = p.stats || m.stats || {};
    const isWin = !!(s.win || s.winner);
    if (isWin) wins++;

    const champId = Number(p.championId || m.championId || 0);
    if (champId > 0) {
      const existing = champStats.get(champId) || {
        champId,
        name: p.championName || m.championName || championNames[champId] || `Champion ${champId}`,
        games: 0,
        wins: 0,
        k: 0,
        d: 0,
        a: 0,
      };
      existing.games++;
      if (isWin) existing.wins++;
      existing.k += s.kills || 0;
      existing.d += s.deaths || 0;
      existing.a += s.assists || 0;
      champStats.set(champId, existing);
    }

    totalKills += s.kills || 0;
    totalDeaths += s.deaths || 0;
    totalAssists += s.assists || 0;
    totalDmg += s.totalDamageDealtToChampions || 0;
    totalGold += s.goldEarned || 0;
    totalVis += s.visionScore || 0;
    if (typeof s.totalDamageDealtToChampions === 'number') damageGames++;
    if (typeof s.goldEarned === 'number') goldGames++;
    if (typeof s.visionScore === 'number') visionGames++;
    totalCs += (s.totalMinionsKilled || 0) + (s.neutralMinionsKilled || 0);

    // Calculate streak
    if (streakDirection === 0) {
      streakDirection = isWin ? 1 : -1;
      streak = 1;
    } else if (!streakEnded && ((isWin && streakDirection > 0) || (!isWin && streakDirection < 0))) {
      streak++;
    } else { streakEnded = true; }
  });

  const totalGames = filteredMatches.length;
  const wrPct = totalGames > 0 ? Math.round((wins / totalGames) * 100) : 0;
  const avgKda = totalDeaths > 0 ? ((totalKills + totalAssists) / totalDeaths).toFixed(2) : 'Perfect';
  const avgDmg = damageGames > 0 ? Math.round(totalDmg / damageGames).toLocaleString() : '—';
  const avgGold = goldGames > 0 ? Math.round(totalGold / goldGames).toLocaleString() : '—';
  const avgVis = visionGames > 0 ? (totalVis / visionGames).toFixed(1) : '—';
  const topChamps = [...champStats.values()]
    .sort((x, y) => y.games - x.games || y.wins - x.wins)
    .slice(0, 3);
  const streakText = streakDirection > 0 ? `W${streak}` : streakDirection < 0 ? `L${streak}` : '-';
  const arenaMatches = filteredMatches.filter(isArenaMatch);
  const arenaTelemetry = arenaMatches.map((match) => normalizeArenaMatch(match));
  const arenaPlacements = arenaTelemetry.map((telemetry) => telemetry.placement).filter((placement): placement is number => placement !== null);
  const arenaFame = arenaTelemetry.map((telemetry) => telemetry.fame).filter((fame): fame is number => fame !== null);
  const arenaAveragePlacement = arenaPlacements.length ? (arenaPlacements.reduce((sum, placement) => sum + placement, 0) / arenaPlacements.length).toFixed(1) : '—';
  const arenaAverageFame = arenaFame.length ? Math.round(arenaFame.reduce((sum, fame) => sum + fame, 0) / arenaFame.length).toLocaleString() : '—';
  const trend = filteredMatches.slice(0, 12).reverse().map((match) => {
    const participant = signedInParticipant(match, accountPuuid) || {};
    const stats = participant.stats || match.stats || {};
    return Boolean(stats.win || stats.winner);
  });
  const exportMatches = () => {
    const rows = filteredMatches.map((match) => {
      const participant = signedInParticipant(match, accountPuuid) || {};
      const stats = participant.stats || match.stats || {};
      return [match.gameId || '', formatKnownQueue(Number(match.queueId) || 0, String(match.gameMode || ''), 'Match'), stats.win || stats.winner ? 'Victory' : 'Defeat', stats.kills || 0, stats.deaths || 0, stats.assists || 0, match.gameDuration || 0].join(',');
    });
    const csv = ['game_id,queue,result,kills,deaths,assists,duration_seconds', ...rows].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `riftops-match-history-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const headerActions = (
    <>
      <button type="button" onClick={exportMatches} disabled={loading || filteredMatches.length === 0} className="page-header__icon-action" title="Export filtered matches" aria-label="Export filtered matches">
        <Download />
      </button>
      <GlassSelect
        value={String(gameCount)}
        onChange={(val) => setGameCount(Number(val))}
        ariaLabel="Number of games"
        menuTitle="Match fetch window"
        searchable={false}
        minMenuWidth={175}
        options={[
          { value: '20', label: '20 games', icon: <History className="w-3.5 h-3.5 text-cyan-300" /> },
          { value: '50', label: '50 games', icon: <History className="w-3.5 h-3.5 text-cyan-300" /> },
          { value: '100', label: '100 games', icon: <History className="w-3.5 h-3.5 text-cyan-300" /> },
        ]}
      />
      <button type="button" onClick={() => void loadData(true)} disabled={loading} aria-busy={loading} className="page-header__icon-action" title="Refresh match history" aria-label="Refresh match history">
        <RefreshCw className={loading ? 'animate-spin' : ''} />
      </button>
    </>
  );

  const hasActiveFilters = queueFilter !== 'all' || resultFilter !== 'all' || periodFilter !== 'all' || champSearch.trim() !== '';
  const uiState = resolveUIState({
    hasData: matches.length > 0,
    loading,
    error,
    offline: !connected && matches.length === 0 && !loading,
    hasActiveFilters,
    totalCount: matches.length,
  });

  const resetFilters = () => {
    setQueueFilter('all');
    setResultFilter('all');
    setPeriodFilter('all');
    setChampSearch('');
  };

  const donutRadius = 22;
  const donutCircumference = 2 * Math.PI * donutRadius;
  const donutOffset = donutCircumference - (wrPct / 100) * donutCircumference;

  return (
    <div className="ro-history-page">
      {confirmReplay && <ConfirmModal action={confirmReplay} onClose={() => setConfirmReplay(null)} />}
      <PageHeader
        variant="data"
        icon={History}
        eyebrow="MATCH INTELLIGENCE"
        title="Match history"
        description="Review recent games, track combat trends, and inspect full 10-player scoreboards."
        meta={uiState.primary === 'offline' ? <span className="page-header__badge">League offline</span> : <span className="page-header__badge">{uiState.primary === 'loading' ? "Loading history" : uiState.primary === 'error' ? "History unavailable" : `${filteredMatches.length} matches · ${dataSource}`}</span>}
        actions={uiState.primary === 'offline' ? (
          <button type="button" onClick={() => void loadData(true)} disabled={loading} aria-busy={loading} className="page-header__icon-action" title="Refresh match history" aria-label="Refresh match history">
            <RefreshCw className={loading ? 'animate-spin' : ''} />
          </button>
        ) : headerActions}
      />

      {uiState.primary === 'ready' && (uiState.isRefreshing || uiState.partialError || copyFeedback) && (
        <div className="space-y-2">
          {(uiState.isRefreshing || uiState.partialError) && (
            <RefreshIndicator
              refreshing={uiState.isRefreshing}
              label="Refreshing match history…"
              error={uiState.partialError}
              onRetry={() => void loadData(true)}
            />
          )}
          {copyFeedback && (
            <StateBanner kind="info" compact message={copyFeedback} actionLabel="Dismiss" onAction={() => setCopyFeedback('')} />
          )}
        </div>
      )}

      {/* Frosted Glass Summary Overview Card */}
      {uiState.primary === 'ready' && filteredMatches.length > 0 && (
        <section className="ro-history-overview" aria-label="Match history summary">
          <div className="ro-history-overview__grid">
            <div className="ro-history-winrate-donut">
              <div className="ro-history-donut-svg">
                <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden="true">
                  <circle cx="27" cy="27" r={donutRadius} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="5" />
                  <circle
                    cx="27"
                    cy="27"
                    r={donutRadius}
                    fill="none"
                    stroke={wrPct >= 50 ? '#34d399' : '#fb7185'}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={donutCircumference}
                    strokeDashoffset={donutOffset}
                  />
                </svg>
                <span className="ro-history-donut-pct">{wrPct}%</span>
              </div>
              <div>
                <small className="block text-[11px] font-semibold uppercase tracking-wider text-[#9794ac]">Winrate</small>
                <strong className="text-sm font-bold text-white tabular-nums">{wins}W {totalGames - wins}L</strong>
                <span className="block text-[11px] text-[#b6b3c9] tabular-nums">{totalGames} games</span>
              </div>
            </div>

            <div className="ro-history-kpis">
              <div className="ro-history-kpi">
                <small>Avg KDA</small>
                <strong className="text-cyan-200">{avgKda}</strong>
              </div>
              <div className="ro-history-kpi">
                <small>Current Streak</small>
                <strong className={streakDirection > 0 ? 'text-emerald-300' : 'text-rose-300'}>{streakText}</strong>
              </div>
              <div className="ro-history-kpi">
                <small>Avg Damage</small>
                <strong className="text-cyan-300">{avgDmg}</strong>
              </div>
              <div className="ro-history-kpi">
                <small>Avg Gold</small>
                <strong className="text-slate-100">{avgGold}</strong>
              </div>
              <div className="ro-history-kpi">
                <small>Avg Vision</small>
                <strong className="text-cyan-300">{avgVis}</strong>
              </div>
            </div>
          </div>

          {topChamps.length > 0 && (
            <div className="pt-3 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {topChamps.map((champ) => {
                const cWr = Math.round((champ.wins / champ.games) * 100);
                const cKda = champ.d > 0 ? ((champ.k + champ.a) / champ.d).toFixed(2) : 'Perfect';
                return (
                  <div
                    key={champ.champId}
                    className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-white/[0.032] min-w-0"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={`/lol-game-data/assets/v1/champion-icons/${champ.champId}.png`}
                        alt={champ.name}
                        width={32}
                        height={32}
                        className="w-8 h-8 rounded-lg object-cover bg-white/[0.05] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-50 truncate">{champ.name}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {champ.wins}W {champ.games - champ.wins}L · {cKda} KDA
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-bold tabular-nums shrink-0 ${
                        cWr >= 60 ? 'text-emerald-300' : cWr < 45 ? 'text-rose-300' : 'text-slate-200'
                      }`}
                    >
                      {cWr}%
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="ro-history-trend-bar">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9794ac] shrink-0">Last {trend.length} games</span>
            <div className="ro-history-trend-pills" role="img" aria-label={`Recent trend: ${trend.filter(Boolean).length} wins out of ${trend.length} recent games`}>
              {trend.map((win, index) => (
                <span
                  key={index}
                  title={win ? 'Victory' : 'Defeat'}
                  className={`ro-history-trend-pill ${win ? 'is-win' : 'is-loss'}`}
                >
                  {win ? 'W' : 'L'}
                </span>
              ))}
            </div>
            <span className="text-[11px] text-[#798499] shrink-0">oldest → newest</span>
          </div>
        </section>
      )}

      {uiState.primary === 'ready' && arenaMatches.length > 0 && (queueFilter === 1700 || arenaMatches.length === filteredMatches.length || arenaPlacements.length > 0) && (
        <section className="arena-history-summary" aria-label="Arena history summary">
          <div><small>ARENA HISTORY</small><strong>{arenaMatches.length} games</strong><span>Filtered selection</span></div>
          <div><small>AVG PLACEMENT</small><strong>{arenaAveragePlacement === '—' ? arenaAveragePlacement : `#${arenaAveragePlacement}`}</strong><span>Exposed placements</span></div>
          <div><small>AVG FAME</small><strong>{arenaAverageFame}</strong><span>League telemetry</span></div>
          <div><small>DETAILS</small><strong>Inspect game</strong><span>Round, partner &amp; augments</span></div>
        </section>
      )}

      {/* Unified Frosted Command Filter Bar */}
      {uiState.primary === 'ready' && (
        <div className="ro-history-filters">
          <div className="ro-history-search">
            <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" aria-hidden="true" />
            <input
              aria-label="Filter by champion"
              value={champSearch}
              onChange={(event) => setChampSearch(event.target.value)}
              placeholder="Search champion…"
            />
            {champSearch && (
              <button type="button" onClick={() => setChampSearch('')} aria-label="Clear champion search" className="text-[#8b96ab] hover:text-white cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="ro-history-filter-selects">
            <GlassSelect
              ariaLabel="Filter match queue"
              menuTitle="Queue mode filter"
              active={queueFilter !== 'all'}
              value={String(queueFilter)}
              onChange={(val) => setQueueFilter(val === 'all' ? 'all' : Number(val))}
              searchable={false}
              minMenuWidth={240}
              options={[
                { value: 'all', label: 'All queues', description: 'Every matchmade mode', accentColor: '#22d3ee', icon: <Swords className="w-3.5 h-3.5 text-cyan-300" /> },
                { value: '420', label: 'Ranked Solo', description: 'Solo / Duo Summoner’s Rift', accentColor: '#67e8f9', icon: <Trophy className="w-3.5 h-3.5 text-cyan-200" /> },
                { value: '440', label: 'Ranked Flex', description: 'Team Ranked 5v5', accentColor: '#67e8f9', icon: <Shield className="w-3.5 h-3.5 text-cyan-300" /> },
                { value: '450', label: 'ARAM', description: 'Howling Abyss 5v5', accentColor: '#38bdf8', icon: <Flame className="w-3.5 h-3.5 text-[#38bdf8]" /> },
                { value: '400', label: 'Draft', description: 'Normal Draft Pick', accentColor: '#9ba6b8', icon: <Swords className="w-3.5 h-3.5 text-[#9ba6b8]" /> },
                { value: '1700', label: 'Arena', description: '2v2v2v2v2v2v2v2 Arena', accentColor: '#67e8f9', icon: <Flame className="w-3.5 h-3.5 text-cyan-300" /> },
              ]}
            />

            <GlassSelect
              ariaLabel="Time range"
              menuTitle="History window"
              active={periodFilter !== 'all'}
              value={periodFilter}
              onChange={setPeriodFilter}
              searchable={false}
              minMenuWidth={210}
              options={Object.entries(PERIODS).map(([key, period]) => ({
                value: key,
                label: period.label,
                accentColor: '#22d3ee',
                icon: <Clock3 className="w-3.5 h-3.5 text-cyan-300" />,
              }))}
            />

            <GlassSelect
              ariaLabel="Filter by match result"
              menuTitle="Outcome filter"
              active={resultFilter !== 'all'}
              value={resultFilter}
              onChange={(val) => setResultFilter(val as 'all' | 'win' | 'loss')}
              searchable={false}
              minMenuWidth={205}
              options={[
                { value: 'all', label: 'All results', description: 'Wins and defeats' },
                { value: 'win', label: 'Wins', description: 'Victories only', accentColor: '#10b981', icon: <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> },
                { value: 'loss', label: 'Losses', description: 'Defeats only', accentColor: '#f43f5e', icon: <span className="w-2.5 h-2.5 rounded-full bg-rose-400" /> },
              ]}
            />

            <GlassSelect
              ariaLabel="Row density"
              menuTitle="Card density"
              value={density}
              onChange={(val) => setDensity(val as 'comfortable' | 'compact')}
              searchable={false}
              options={[
                { value: 'comfortable', label: 'Comfortable', icon: <LayoutGrid className="w-3.5 h-3.5 text-cyan-300" /> },
                { value: 'compact', label: 'Compact', icon: <LayoutGrid className="w-3.5 h-3.5 text-[#9ba6b8]" /> },
              ]}
            />

            {hasActiveFilters && (
              <button type="button" className="ro-history-reset-btn" onClick={resetFilters}>
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
            )}
          </div>
        </div>
      )}

      {/* Context-aware initial loading skeleton (only when no cached matches exist) */}
      {uiState.primary === 'loading' && (
        <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading match history">
          <SkeletonKpiStrip count={4} />
          <SkeletonRowList count={5} />
        </div>
      )}

      {/* Offline or Fatal Error states */}
      {uiState.primary === 'offline' && (
        <OfflineStandby
          icon={WifiOff}
          title="Connect League to inspect match history"
          description="Launch the League Client and sign in, or configure a Riot API key in Settings for offline Match-V5 lookups."
          primaryAction={
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('riftops:navigate', { detail: 'play' }))}
              className="btn-primary"
            >
              Open Play &amp; Queue
            </button>
          }
          secondaryAction={
            <button type="button" onClick={() => void loadData(true)} className="btn-secondary">
              <RefreshCw /> Retry
            </button>
          }
          highlights={[
            { icon: Trophy, title: 'Combat & KDA Trends', detail: 'Track recent winrate streaks, damage share, gold, and vision scores.' },
            { icon: Swords, title: 'Full 10-Player Scoreboards', detail: 'Inspect builds, runes, damage breakdowns, and lane matchups.' },
            { icon: Flame, title: 'Arena & Replay Export', detail: 'Review Arena placements, augments, and open replays directly.' },
          ]}
        />
      )}

      {uiState.primary === 'error' && (
        <StatePanel
          kind="error"
          icon={Swords}
          title="Match history unavailable"
          description={error || 'Could not retrieve match history.'}
          action={
            <button type="button" onClick={() => void loadData(true)} className="btn-secondary">
              <RefreshCw /> Retry
            </button>
          }
        />
      )}

      {/* The empty and filtered views share the same history actions. */}
      {['ready', 'empty', 'no-results'].includes(uiState.primary) && (
        <div className="space-y-2.5">
          {filteredMatches.length === 0 ? (
            <StatePanel
              kind={matches.length === 0 ? 'empty' : 'no-results'}
              icon={History}
              title={matches.length === 0 ? 'No matches recorded yet' : 'No games found with these filters'}
              description={
                matches.length === 0
                  ? 'League returned an empty match list for this account. Play a game or refresh to check again.'
                  : 'Try another queue, time range, or champion search to see more games.'
              }
              action={
                matches.length === 0 ? (
                  <button type="button" className="btn-secondary" onClick={() => void loadData(true)}>
                    <RefreshCw /> Refresh
                  </button>
                ) : (
                  <button type="button" className="btn-secondary" onClick={resetFilters}>
                    Reset filters
                  </button>
                )
              }
            />
          ) : (
            filteredMatches.map((m, idx) => {
              const gameId = m.gameId || idx;
              const isExpanded = expandedId === gameId;
              const participant = signedInParticipant(m, accountPuuid) || {};
              const stats = participant.stats || m.stats || {};
              const isWin = !!(stats.win || stats.winner);
              const kills = stats.kills || 0;
              const deaths = stats.deaths || 0;
              const assists = stats.assists || 0;
              const kdaRatio = deaths === 0 ? 'Perfect' : ((kills + assists) / deaths).toFixed(2);
              const durationMins = Math.floor((m.gameDuration || 0) / 60);
              const durationSecs = (m.gameDuration || 0) % 60;
              const queueName = formatKnownQueue(Number(m.queueId) || 0, String(m.gameMode || ''), 'Match');
              const champId = participant.championId || m.championId || 0;
              const championName = participant.championName || m.championName || championNames[champId] || (champId ? `Champion ${champId}` : 'Unknown champion');

              const spell1 = assets.spells.get(Number(participant.spell1Id));
              const spell2 = assets.spells.get(Number(participant.spell2Id));
              const selectedRunes = runeSelection(participant);
              const matchCs = (stats.totalMinionsKilled || 0) + (stats.neutralMinionsKilled || 0);
              const csPerMin = m.gameDuration ? (matchCs / (m.gameDuration / 60)).toFixed(1) : '0.0';
              const matchGold = stats.goldEarned || 0;
              const matchDmg = stats.totalDamageDealtToChampions || 0;

              return (
                <div
                  key={gameId}
                  className={`ro-match-card ${isWin ? 'is-victory' : 'is-defeat'} ${density === 'compact' ? 'is-compact' : ''} ${isExpanded ? 'is-expanded' : ''}`}
                >
                  <div className="ro-match-row">
                    {/* Col 1: Identity & Outcome */}
                    <div className="ro-match-identity">
                      {champId > 0 && (
                        <div className="ro-match-avatar-box">
                          <SafeImage
                            src={`/lol-game-data/assets/v1/champion-icons/${champId}.png`}
                            alt=""
                            loading="lazy"
                            fallback={
                              <span className="w-full h-full grid place-items-center text-xs font-bold text-cyan-300" aria-hidden="true">
                                {championName.slice(0, 2).toUpperCase()}
                              </span>
                            }
                          />
                        </div>
                      )}

                      <div className="ro-match-spells-runes">
                        {spell1 ? <RiotAssetImage path={spell1.iconPath} alt={spell1.name} title={spell1.name} loading="lazy" /> : <span />}
                        {spell2 ? <RiotAssetImage path={spell2.iconPath} alt={spell2.name} title={spell2.name} loading="lazy" /> : <span />}
                        {selectedRunes.perks.slice(0, 1).map((id) => {
                          const perk = assets.perks.get(id);
                          return <RiotAssetImage key={id} path={perk?.iconPath} alt={perk?.name || ''} title={`Keystone: ${perk?.name || id}`} loading="lazy" />;
                        })}
                        {selectedRunes.styles.slice(1, 2).map((id) => {
                          const style = assets.styles.get(id);
                          return <RiotAssetImage key={id} path={style?.iconPath} alt={style?.name || ''} title={`Secondary: ${style?.name || id}`} loading="lazy" />;
                        })}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`ro-match-outcome-pill ${isWin ? 'is-win' : 'is-loss'}`}>
                            {isWin ? 'Victory' : 'Defeat'}
                          </span>
                          <span className="ro-match-queue-chip">{queueName}</span>
                        </div>
                        <strong className="block text-sm font-bold text-white truncate mt-0.5">{championName}</strong>
                        <p className="text-[11px] text-[#8b96ab] m-0">{matchDate(m)} · {durationMins}m {durationSecs}s</p>
                      </div>
                    </div>

                    {/* Col 2: KDA */}
                    <div className="ro-match-kda-cell">
                      <span className="ro-match-kda-score">
                        {kills} / <span className="text-rose-400">{deaths}</span> / {assists}
                      </span>
                      <span className="ro-match-kda-ratio">
                        {kdaRatio === 'Perfect' ? 'Perfect KDA' : `${kdaRatio}:1 KDA`}
                      </span>
                    </div>

                    {/* Col 3: Farm, Gold & Damage */}
                    <div className="ro-match-telemetry-cell">
                      <div className="ro-match-telemetry-row">
                        <span><strong>{matchCs}</strong> CS ({csPerMin}/m)</span>
                      </div>
                      <div className="ro-match-telemetry-row">
                        <span><strong>{(matchGold / 1000).toFixed(1)}k</strong> gold</span>
                        <span>·</span>
                        <span><strong>{matchDmg.toLocaleString()}</strong> dmg</span>
                      </div>
                    </div>

                    {/* Col 4: Items */}
                    <div className="shrink-0">
                      <ItemStrip stats={stats} assets={assets} compact />
                    </div>

                    {/* Col 5: Actions */}
                    <div className="ro-match-actions" onClick={(event) => event.stopPropagation()}>
                      <button type="button" className="ro-match-icon-btn" title="Copy Game ID" onClick={() => void copyGameID(Number(gameId))}>
                        {copiedGameId === Number(gameId) ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedGameId === Number(gameId) ? 'Copied' : 'ID'}</span>
                      </button>
                      {(() => {
                        const status = replayStatus[Number(gameId)] || {};
                        const busy = replayBusy === Number(gameId);
                        if (status.status === 'ready') {
                          return (
                            <button type="button" className="ro-match-icon-btn" onClick={() => void handleReplay(Number(gameId), 'watch')} disabled={busy}>
                              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                              <span>Watch</span>
                            </button>
                          );
                        }
                        if (status.status === 'downloading') {
                          return (
                            <button type="button" className="ro-match-icon-btn" disabled>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>{Math.round(Number(status.progress || 0))}%</span>
                            </button>
                          );
                        }
                        if (['expired', 'unavailable', 'failed'].includes(status.status)) {
                          return (
                            <button type="button" className="ro-match-icon-btn" disabled={busy || status.status === 'expired'} title={status.detail || status.error || 'Replay unavailable'} onClick={() => void handleReplay(Number(gameId))}>
                              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                              <span>{status.status === 'expired' ? 'Expired' : 'Replay'}</span>
                            </button>
                          );
                        }
                        return (
                          <button type="button" className="ro-match-icon-btn" onClick={() => void handleReplay(Number(gameId), 'download')} disabled={busy}>
                            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                            <span>Replay</span>
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        className="ro-match-details-btn"
                        aria-expanded={isExpanded}
                        aria-controls={`match-details-${gameId}`}
                        aria-label={`${isExpanded ? 'Hide' : 'Show'} ${championName} match details`}
                        onClick={() => void handleExpand(gameId)}
                      >
                        <span>{isExpanded ? 'Close' : 'Details'}</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div id={`match-details-${gameId}`}>
                      {detailErrors[gameId] && (
                        <div className="history-detail-error" role="alert">
                          <span>{detailErrors[gameId]}</span>
                          <button type="button" className="btn-secondary" onClick={() => void handleExpand(gameId, true)}>
                            Retry details
                          </button>
                        </div>
                      )}
                      <MatchDetails
                        match={m}
                        detail={gameDetails[gameId]}
                        loading={loadingDetail === gameId}
                        player={participant}
                        queueName={queueName}
                        championName={championName}
                        championNames={championNames}
                        assets={assets}
                        streamerMode={streamerMode}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
          {paginationError && (
            <StateBanner
              kind="partial-error"
              compact
              message={paginationError}
              actionLabel="Retry"
              actionDisabled={loadingMore}
              onAction={() => void appendPage(false)}
            />
          )}
          {hasMore && <div className="incremental-actions match-history__load-actions"><button type="button" className="skin-vault-results__more" disabled={loadingMore} onClick={() => void appendPage(false)}>{loadingMore ? <Loader2 className="animate-spin" /> : <ChevronDown />}Load 50 more matches</button><button type="button" className="skin-vault-results__more" disabled={loadingMore} onClick={() => void appendPage(true)}>{loadingMore ? <Loader2 className="animate-spin" /> : <History />}Load all available <span>up to 500 safely</span></button></div>}
        </div>
      )}
    </div>
  );
}
