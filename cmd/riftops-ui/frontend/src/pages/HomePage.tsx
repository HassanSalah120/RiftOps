import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Check,
  CircleUserRound,
  ChevronDown,
  ChevronRight,
  Ghost,
  Gem,
  History,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  Swords,
  Trophy,
  Zap,
} from 'lucide-react';
import '../styles/overview.css';
import type { ConfirmAction, Snapshot, Tab } from '../types';
import {
  captureSavedLogin,
  fetchConnectedLeagueAccount,
  fetchCurrentProfileBackground,
  fetchDDragonVersion,
  fetchLaunchProfiles,
  fetchLCUFriends,
  fetchLCUHonor,
  fetchLCULoot,
  fetchLCUMatchHistory,
  fetchLCUProfile,
  fetchLCUProfileRegalia,
  fetchLCUWallet,
  fetchProgressMastery,
  fetchProgressMissions,
  fetchProgressRewards,
  fetchProxySetupStatus,
  fetchQoLPreferences,
  lcuAutoAccept,
  saveQoLPreferences,
  type AccountHonor,
  type ConnectedLeagueAccount,
  type CurrentProfileBackground,
  type LaunchProfile,
  type LCULeagueEntry,
  type LCUProfile,
  type ProxySetupStatus,
  type QoLPreferences,
} from '../api';
import { resolveMissionRewardVisual } from '../lib/leagueCatalog';
import { resolveBackgroundSplashSources } from '../lib/skinAssets';
import {
  friendName,
  isFriendInGame,
  isFriendOnline,
  normalizeFriend,
  type Friend,
} from '../lib/socialFriends';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { accountRankLabel, normalizeRegionLabel } from '../lib/accountRank';
import {
  cleanMissionText,
  isActiveMissionStatus,
  isDisplayableMission,
  localHistoryParticipant,
  type MatchIdentity,
  type MatchParticipant,
} from '../lib/apexTelemetry';
import { formatKnownQueue } from '../lib/liveSession';
import ClashBoard from '../components/ClashBoard';
import ConfirmModal from '../components/ConfirmModal';
import { EmptyState, ProfileAvatar, SafeImage } from '../components/DesignPrimitives';
import { RefreshIndicator, Skeleton, SkeletonRowList, StateBanner } from '../components/StatePrimitives';
import GameSelector from '../components/GameSelector';
import PhoneCompanionPanel from '../components/PhoneCompanionPanel';
import { asRecord, asRecords, errorCode, errorMessage } from '../lib/errors';

type HomeMatchEntry = {
  gameId?: number | string;
  queueId?: number | string;
  gameMode?: string;
  gameDuration?: number;
  gameCreation?: number | string;
  gameStartTimestamp?: number | string;
  participants?: MatchParticipant[];
  participantIdentities?: MatchIdentity[];
};

type HomeMissionEntry = {
  id?: string | number;
  title?: string;
  description?: string;
  helperText?: string;
  status?: string;
  endAt?: string | number;
  rewards?: Array<Record<string, unknown>>;
  objectives?: Array<{
    current?: number;
    progress?: number;
    currentProgress?: number;
    goal?: number;
    target?: number;
    total?: number;
  }>;
};

type HomeMasteryEntry = {
  championId: number;
  level: number;
  points: number;
  highestGrade: string;
};

type HomeLootItem = {
  lootId?: string;
  type?: string;
  count?: number;
  upgradeEssenceValue?: number;
};

export interface HomePageProps {
  snapshot: Snapshot;
  lcuConnected: boolean;
  leaguePhase: string;
  leagueStatus: string;
  remoteClient: boolean;
  activeProfileId?: string;
  onRefreshSnapshot: () => Promise<void>;
  setActiveTab: (tab: Tab) => void;
  onOpenProxySettings?: () => void;
  onToggleMasking?: (enabled: boolean) => void;
  showToast: (title: string, message: string, type?: 'info' | 'success' | 'error') => void;
  handleLaunch: () => void;
  handleRestart: () => void;
  handleStop: () => void;
  handleSetGame: (game: string) => void;
  selectedGame: string;
  gameInfo?: { value: string; label: string; color: string; bg: string };
  launchStage: 'idle' | 'checking' | 'starting' | 'waiting' | 'ready';
  homeAction: string;
  isIdle: boolean;
}

const DEFAULT_QOL_PREFS: QoLPreferences = {
  autoAccept: false,
  autoAcceptDelaySeconds: 0,
  autoAcceptRandomDelay: false,
  autoPlayAgain: false,
  autoHonor: false,
  autoStartQueue: false,
  autoClaimRewards: false,
  grindMode: false,
};

function timeAgo(dateOrTimestamp: number | string): string {
  if (!dateOrTimestamp) return '';
  const ts =
    typeof dateOrTimestamp === 'number' && dateOrTimestamp < 10_000_000_000
      ? dateOrTimestamp * 1000
      : new Date(dateOrTimestamp).getTime();
  if (Number.isNaN(ts) || ts <= 0) return '';
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function matchOutcome(participant: { win?: unknown; stats?: { win?: unknown } } | null): 'win' | 'loss' | 'unknown' {
  const win = participant?.stats?.win ?? participant?.win;
  if (win === true || String(win).toLowerCase() === 'win') return 'win';
  if (win === false || String(win).toLowerCase() === 'fail' || String(win).toLowerCase() === 'loss') return 'loss';
  return 'unknown';
}

function formatRankedEntry(entry: LCULeagueEntry | undefined, fallbackLabel: string) {
  if (!entry?.tier || entry.tier.toUpperCase() === 'NONE' || entry.tier.toUpperCase() === 'UNRANKED') {
    return null;
  }
  const tierUpper = entry.tier.toUpperCase();
  const tierName = tierUpper.charAt(0) + tierUpper.slice(1).toLowerCase();
  const isApex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(tierUpper);
  const division = isApex ? '' : entry.rank || entry.division || '';
  const lpNum = Math.max(0, Number(entry.leaguePoints || 0));
  const wins = Number(entry.wins || 0);
  const losses = Number(entry.losses || 0);
  const total = wins + losses;
  return {
    tierLower: tierUpper.toLowerCase(),
    tierLabel: `${tierName}${division ? ` ${division}` : ''}`,
    lpNum,
    lpLabel: `${lpNum} LP`,
    lpProgress: isApex ? Math.min(100, Math.round((lpNum / 1000) * 100)) : Math.min(100, lpNum),
    wins,
    losses,
    winrate: total > 0 ? Math.round((wins / total) * 100) : null,
    queueLabel: fallbackLabel,
  };
}

function formatCompactPoints(points: number): string {
  if (!Number.isFinite(points) || points <= 0) return '0';
  if (points >= 1_000_000) return `${(points / 1_000_000).toFixed(1)}M`;
  if (points >= 1000) return `${Math.round(points / 1000).toLocaleString()}k`;
  return points.toLocaleString();
}

function missionObjectiveState(mission: HomeMissionEntry): {
  current: number;
  goal: number;
  ratio: number;
  readyToClaim: boolean;
} {
  const statusUpper = String(mission.status || '').toUpperCase();
  const objectives = Array.isArray(mission.objectives) ? mission.objectives : [];
  const obj = objectives[0];
  const current = Number(obj?.current ?? obj?.progress ?? obj?.currentProgress ?? 0);
  const goal = Number(obj?.goal ?? obj?.target ?? obj?.total ?? 1);
  const ratio = goal > 0 ? Math.min(100, Math.round((current / goal) * 100)) : 0;
  const allFull =
    objectives.length > 0 &&
    objectives.every((entry) => {
      const c = Number(entry?.current ?? entry?.progress ?? entry?.currentProgress ?? 0);
      const g = Number(entry?.goal ?? entry?.target ?? entry?.total ?? 1);
      return g > 0 && c >= g;
    });
  const readyToClaim =
    statusUpper !== 'COMPLETED' &&
    (allFull || statusUpper.includes('REWARD') || statusUpper.includes('CLAIM'));
  return { current, goal, ratio, readyToClaim };
}

const shortcuts = (online: boolean): { tab: Tab; art: string; label: string; icon: typeof Trophy }[] => [
  { tab: 'skins', art: 'mask', label: 'Skin library', icon: Sparkles },
  online
    ? { tab: 'progress', art: 'citadel', label: 'Progress', icon: Trophy }
    : { tab: 'play', art: 'citadel', label: 'Play & Queue', icon: Swords },
  { tab: 'loot', art: 'treasure', label: 'Hextech Loot', icon: Gem },
];

function compactHeroButtonLabel(
  isOnline: boolean,
  isReadyCheck: boolean,
  acceptingMatch: boolean,
  isInGame: boolean,
  isChampSelect: boolean,
  isEndOfGame: boolean,
  launchStage: HomePageProps['launchStage'],
): string {
  if (!isOnline) {
    if (launchStage === 'checking') return 'Checking…';
    if (launchStage === 'starting') return 'Starting…';
    if (launchStage === 'waiting') return 'Connecting…';
    if (launchStage === 'ready') return 'Ready';
    return 'Launch game';
  }
  if (isReadyCheck) return acceptingMatch ? 'Accepting…' : 'Accept Match';
  if (isInGame) return 'Open Live Game';
  if (isChampSelect) return 'Open Champ Select';
  if (isEndOfGame) return 'Review Match';
  return 'Play & Queue';
}

export default function HomePage({
  snapshot,
  lcuConnected,
  leaguePhase,
  remoteClient,
  activeProfileId,
  onRefreshSnapshot,
  setActiveTab,
  onOpenProxySettings,
  onToggleMasking,
  showToast,
  handleLaunch,
  handleRestart,
  handleStop,
  handleSetGame,
  selectedGame,
  gameInfo,
  launchStage,
  homeAction,
  isIdle,
}: HomePageProps) {
  const { connected, pageVisible, performanceMode, streamerMode, qol } = useLCUConnection();

  const [profile, setProfile] = useState<LCUProfile | null>(null);
  const [version, setVersion] = useState('');
  const [loadingHome, setLoadingHome] = useState(false);
  const [hasLoadedHome, setHasLoadedHome] = useState(false);
  const [profiles, setProfiles] = useState<LaunchProfile[]>([]);
  const [connectedAccount, setConnectedAccount] = useState<ConnectedLeagueAccount | null>(null);
  const [savingSession, setSavingSession] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmAction | null>(null);

  const [recentMatches, setRecentMatches] = useState<HomeMatchEntry[]>([]);
  const [championNames, setChampionNames] = useState<Record<number, string>>({});
  const [itemCatalog, setItemCatalog] = useState<Record<number, { name: string; icon: string }>>({});
  const [onlineFriends, setOnlineFriends] = useState<Friend[]>([]);
  const [missions, setMissions] = useState<HomeMissionEntry[]>([]);
  const [pendingGrantsCount, setPendingGrantsCount] = useState(0);
  const [topMastery, setTopMastery] = useState<HomeMasteryEntry[]>([]);
  const [wallet, setWallet] = useState<Record<string, number> | null>(null);
  const [lootItems, setLootItems] = useState<HomeLootItem[]>([]);
  const [qolPrefs, setQolPrefs] = useState<QoLPreferences>(DEFAULT_QOL_PREFS);
  const [savingControl, setSavingControl] = useState('');

  const [backgroundSkin, setBackgroundSkin] = useState<CurrentProfileBackground | null>(null);
  const [bgSplashIdx, setBgSplashIdx] = useState(0);
  const [honor, setHonor] = useState<AccountHonor | null>(null);
  const [challengeBadge, setChallengeBadge] = useState<{
    title: string;
    level: string;
    percentile?: number;
  } | null>(null);
  const [acceptingMatch, setAcceptingMatch] = useState(false);
  const [sectionErrors, setSectionErrors] = useState<{ history?: string; missions?: string }>({});
  const [proxySetup, setProxySetup] = useState<ProxySetupStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/lol-game-data/assets/v1/champion-summary.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (cancelled || !Array.isArray(data)) return;
        const map: Record<number, string> = {};
        for (const c of data) {
          const id = Number(c.id);
          if (id > 0 && id < 60000) {
            map[id] = String(c.name || c.alias || `Champion ${id}`);
          }
        }
        setChampionNames(map);
      })
      .catch(() => {});
    fetch('/lol-game-data/assets/v1/items.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data : data && typeof data === 'object' ? Object.values(data) : [];
        const map: Record<number, { name: string; icon: string }> = {};
        for (const raw of rows) {
          if (!raw || typeof raw !== 'object') continue;
          const item = raw as Record<string, unknown>;
          const id = Number(item.id);
          if (!Number.isFinite(id) || id <= 0) continue;
          const icon = typeof item.iconPath === 'string' ? item.iconPath : '';
          if (!icon) continue;
          map[id] = { name: String(item.name || `Item ${id}`), icon };
        }
        setItemCatalog(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const loadHomeData = useCallback(async () => {
    if (!pageVisible) return;
    setLoadingHome(true);
    try {
      const [nextProfiles, nextConnected, ddragon, nextQolPrefs, nextProxySetup] = await Promise.all([
        remoteClient ? Promise.resolve([]) : fetchLaunchProfiles().catch(() => []),
        remoteClient ? Promise.resolve(null) : fetchConnectedLeagueAccount().catch(() => null),
        version ? Promise.resolve({ version }) : fetchDDragonVersion().catch(() => ({ version: '' })),
        remoteClient ? Promise.resolve(null) : fetchQoLPreferences().catch(() => null),
        remoteClient ? Promise.resolve(null) : fetchProxySetupStatus().catch(() => null),
      ]);

      setProfiles(nextProfiles);
      setConnectedAccount(nextConnected);
      if (ddragon?.version) setVersion(ddragon.version);
      if (nextQolPrefs) setQolPrefs(nextQolPrefs);
      if (nextProxySetup) setProxySetup(nextProxySetup);

      if (connected) {
        const [
          profRes,
          histRes,
          friendsRes,
          missionsRes,
          rewardsRes,
          masteryRes,
          walletRes,
          lootRes,
          bgRes,
          honorRes,
          regaliaRes,
        ] = await Promise.allSettled([
          fetchLCUProfile(),
          fetchLCUMatchHistory(0, 6),
          fetchLCUFriends(),
          fetchProgressMissions(),
          fetchProgressRewards(),
          fetchProgressMastery(),
          fetchLCUWallet(),
          fetchLCULoot(),
          fetchCurrentProfileBackground().catch(() => null),
          fetchLCUHonor().catch(() => null),
          fetchLCUProfileRegalia().catch(() => null),
        ]);

        const nextErrors: { history?: string; missions?: string } = {};

        if (profRes.status === 'fulfilled') setProfile(profRes.value);
        if (bgRes.status === 'fulfilled' && bgRes.value) setBackgroundSkin(bgRes.value);
        if (honorRes.status === 'fulfilled' && honorRes.value) setHonor(honorRes.value);
        if (regaliaRes.status === 'fulfilled' && regaliaRes.value?.current) {
          const cur = asRecord(regaliaRes.value.current);
          const titleObj = asRecord(asRecord(cur.title).challengeTitleData);
          const titleName = String(titleObj.challengeName || '').trim();
          const level = String(cur.overallChallengeLevel || '').trim();
          const pct = Number(cur.positionPercentile);
          if (titleName || level) {
            setChallengeBadge({
              title: titleName,
              level,
              percentile: Number.isFinite(pct) && pct > 0 ? pct : undefined,
            });
          }
        }

        if (histRes.status === 'fulfilled' && histRes.value) {
          const matchHistoryData = histRes.value;
          const gamesWrap = asRecord(asRecord(matchHistoryData).games);
          const rows = (Array.isArray(matchHistoryData)
            ? asRecords(matchHistoryData)
            : Array.isArray(gamesWrap.games)
              ? asRecords(gamesWrap.games)
              : []) as HomeMatchEntry[];
          setRecentMatches(rows.slice(0, 5));
        } else if (histRes.status === 'rejected') {
          nextErrors.history = errorMessage(histRes.reason, 'Recent games could not be synced from League.');
        }

        if (friendsRes.status === 'fulfilled' && friendsRes.value) {
          const friendsData = friendsRes.value;
          const friendsWrap = asRecord(friendsData);
          const rawList = Array.isArray(friendsData)
            ? asRecords(friendsData)
            : Array.isArray(friendsWrap.friends)
              ? asRecords(friendsWrap.friends)
              : [];
          const normalized = rawList.map((entry) => normalizeFriend(entry));
          setOnlineFriends(normalized.filter((f) => isFriendOnline(f) || isFriendInGame(f)));
        }

        if (missionsRes.status === 'fulfilled' && Array.isArray(missionsRes.value?.missions)) {
          setMissions(missionsRes.value.missions as HomeMissionEntry[]);
        } else if (missionsRes.status === 'rejected') {
          nextErrors.missions = errorMessage(missionsRes.reason, 'Missions could not be fetched from League.');
        }

        if (rewardsRes.status === 'fulfilled' && Array.isArray(rewardsRes.value?.grants)) {
          setPendingGrantsCount(rewardsRes.value.grants.length);
        }

        if (masteryRes.status === 'fulfilled' && Array.isArray(masteryRes.value?.champions)) {
          const parsedMastery = masteryRes.value.champions
            .map((entry) => {
              const rec = asRecord(entry);
              const rawChampId = Number(rec.championId ?? 0);
              const championId = rawChampId >= 60000 ? rawChampId - 60000 : rawChampId;
              return {
                championId,
                level: Number(rec.championLevel ?? 0),
                points: Number(rec.championPoints ?? 0),
                highestGrade: String(rec.highestGrade || rec.grade || '').trim(),
              };
            })
            .filter((entry) => entry.championId > 0 && entry.points > 0)
            .sort((a, b) => b.points - a.points)
            .slice(0, 3);
          setTopMastery(parsedMastery);
        }

        if (walletRes.status === 'fulfilled' && walletRes.value) {
          setWallet(walletRes.value);
        }
        if (lootRes.status === 'fulfilled' && Array.isArray(lootRes.value)) {
          setLootItems(lootRes.value as HomeLootItem[]);
        }

        setSectionErrors(nextErrors);
      } else {
        setSectionErrors({});
        if (!hasLoadedHome) {
          setProfile(null);
          setRecentMatches([]);
          setOnlineFriends([]);
          setMissions([]);
          setPendingGrantsCount(0);
          setTopMastery([]);
          setWallet(null);
          setLootItems([]);
          setBackgroundSkin(null);
          setHonor(null);
          setChallengeBadge(null);
        }
      }
    } catch {
      // Non-fatal background fetch
    } finally {
      setLoadingHome(false);
      setHasLoadedHome(true);
    }
  }, [connected, hasLoadedHome, pageVisible, remoteClient, version]);

  useEffect(() => {
    void loadHomeData();
    if (!pageVisible) return undefined;
    const interval = performanceMode === 'fast' ? 12_000 : performanceMode === 'quiet' ? 60_000 : 25_000;
    const timer = window.setInterval(() => void loadHomeData(), interval);
    return () => window.clearInterval(timer);
  }, [loadHomeData, pageVisible, performanceMode]);

  const activeProfile = useMemo(() => {
    if (activeProfileId) {
      const match = profiles.find((p) => p.id === activeProfileId);
      if (match) return match;
    }
    return profiles[0] || null;
  }, [activeProfileId, profiles]);

  const activeRegion = useMemo(
    () => normalizeRegionLabel(connectedAccount?.region || activeProfile?.region),
    [connectedAccount, activeProfile],
  );

  const summoner = connected ? profile?.summoner : undefined;
  const riotID = useMemo(() => {
    if (summoner) {
      if (streamerMode) return 'Private profile';
      const name = summoner.gameName || summoner.displayName || 'League account';
      return summoner.tagLine ? `${name}#${summoner.tagLine}` : name;
    }
    if (activeProfile?.riotId) {
      return streamerMode ? 'Private profile' : activeProfile.riotId;
    }
    if (activeProfile?.name) return streamerMode ? 'Private profile' : activeProfile.name;
    return 'League Account';
  }, [summoner, streamerMode, activeProfile]);

  const bgSplashSources = useMemo(
    () => resolveBackgroundSplashSources(backgroundSkin, championNames),
    [backgroundSkin, championNames],
  );

  useEffect(() => {
    setBgSplashIdx(0);
  }, [backgroundSkin?.backgroundSkinId]);

  const activeSplashSrc = bgSplashSources[bgSplashIdx] || '';

  const league = connected ? profile?.league : undefined;
  const soloEntry = league?.find((item) => item.queueType === 'RANKED_SOLO_5x5');
  const flexEntry = league?.find((item) => item.queueType === 'RANKED_FLEX_SR');

  const soloDisplay = useMemo(() => {
    const live = formatRankedEntry(soloEntry, 'RANKED SOLO / DUO') ?? formatRankedEntry(flexEntry, 'RANKED FLEX');
    if (live) return live;
    if (!league && activeProfile?.rank?.solo?.tier) {
      const label = accountRankLabel(activeProfile.rank.solo);
      const parts = label.split('·');
      const lpNum = activeProfile.rank.solo.leaguePoints ?? 0;
      return {
        tierLower: label === 'Unranked' ? 'unranked' : activeProfile.rank.solo.tier.toLowerCase(),
        tierLabel: parts[0]?.trim() || 'Unranked',
        lpNum,
        lpLabel: parts[1]?.trim() || '',
        lpProgress: Math.min(100, lpNum),
        wins: 0,
        losses: 0,
        winrate: null as number | null,
        queueLabel: 'RANKED SOLO / DUO',
      };
    }
    return {
      tierLower: 'unranked',
      tierLabel: 'Unranked',
      lpNum: 0,
      lpLabel: '',
      lpProgress: 0,
      wins: 0,
      losses: 0,
      winrate: null as number | null,
      queueLabel: 'RANKED SOLO / DUO',
    };
  }, [soloEntry, flexEntry, league, activeProfile]);

  const flexDisplay = useMemo(() => {
    const live = formatRankedEntry(flexEntry, 'RANKED FLEX');
    if (live) return live;
    if (!league && activeProfile?.rank?.flex?.tier) {
      const label = accountRankLabel(activeProfile.rank.flex);
      if (label === 'Unranked') return null;
      const parts = label.split('·');
      const lpNum = activeProfile.rank.flex.leaguePoints ?? 0;
      return {
        tierLower: activeProfile.rank.flex.tier.toLowerCase(),
        tierLabel: parts[0]?.trim() || 'Unranked',
        lpNum,
        lpLabel: parts[1]?.trim() || '',
        lpProgress: Math.min(100, lpNum),
        wins: 0,
        losses: 0,
        winrate: null as number | null,
        queueLabel: 'RANKED FLEX',
      };
    }
    return null;
  }, [flexEntry, league, activeProfile]);

  const recentForm = useMemo(() => {
    const outcomes: Array<'W' | 'L'> = [];
    let kills = 0;
    let deaths = 0;
    let assists = 0;
    let counted = 0;
    for (const m of recentMatches.slice(0, 5)) {
      const p = localHistoryParticipant(m, summoner?.puuid);
      if (!p) continue;
      counted += 1;
      const out = matchOutcome(p);
      if (out === 'win') outcomes.push('W');
      else if (out === 'loss') outcomes.push('L');
      const s = p.stats || p;
      const k = Number(s.kills ?? 0);
      const d = Number(s.deaths ?? 0);
      const a = Number(s.assists ?? 0);
      kills += k;
      deaths += d;
      assists += a;
    }
    const wins = outcomes.filter((o) => o === 'W').length;
    const total = outcomes.length;
    return {
      outcomes,
      winrate: total > 0 ? Math.round((wins / total) * 100) : null,
      avgKda: counted > 0 ? (deaths === 0 ? 'Perfect' : ((kills + assists) / deaths).toFixed(2)) : '—',
    };
  }, [recentMatches, summoner?.puuid]);

  const walletSummary = useMemo(() => {
    const lootCount = (lootId: string) =>
      lootItems
        .filter((item) => item.lootId === lootId)
        .reduce((sum, item) => sum + (Number(item.count) || 0), 0);
    const blueEssence =
      wallet?.ip ?? wallet?.blueEssence ?? wallet?.blue_essence ?? (lootItems.length ? lootCount('CURRENCY_champion') : null);
    const riotPoints = wallet?.rp ?? wallet?.RP ?? (lootItems.length ? lootCount('CURRENCY_RP') : null);
    const orangeEssence = lootItems.length ? lootCount('CURRENCY_cosmetic') : (wallet?.orangeEssence ?? null);
    const mythicEssence = lootItems.length ? lootCount('CURRENCY_mythic') : (wallet?.mythicEssence ?? null);
    const oeNumeric = Number(orangeEssence ?? 0);
    const affordableUpgrades = lootItems.filter(
      (item) => Number(item.upgradeEssenceValue) > 0 && Number(item.upgradeEssenceValue) <= oeNumeric,
    ).length;
    const craftableMaterials = lootItems.filter(
      (item) => (Number(item.count) || 0) > 0 && item.type !== 'CURRENCY',
    ).length;
    return {
      blueEssence,
      riotPoints,
      orangeEssence,
      mythicEssence,
      affordableUpgrades,
      craftableMaterials,
    };
  }, [lootItems, wallet]);

  const prioritizedMissions = useMemo(() => {
    return missions
      .filter((m) => {
        if (!isDisplayableMission(m)) return false;
        const st = missionObjectiveState(m);
        return st.readyToClaim || isActiveMissionStatus(m.status);
      })
      .map((m) => ({ mission: m, ...missionObjectiveState(m) }))
      .sort((a, b) => {
        if (a.readyToClaim !== b.readyToClaim) return a.readyToClaim ? -1 : 1;
        return b.ratio - a.ratio;
      })
      .slice(0, 3);
  }, [missions]);

  const handleToggleQuickControl = async (key: 'autoAccept' | 'autoPick' | 'autoClaimRewards' | 'grindMode') => {
    if (savingControl || remoteClient) return;
    setSavingControl(key);
    const prev = qolPrefs;
    const next: QoLPreferences =
      key === 'autoPick'
        ? {
            ...qolPrefs,
            playFlow: {
              ...(qolPrefs.playFlow || {}),
              autoPick: !qolPrefs.playFlow?.autoPick,
            },
          }
        : key === 'autoAccept'
          ? {
              ...qolPrefs,
              autoAccept: !qolPrefs.autoAccept,
              playFlow: {
                ...(qolPrefs.playFlow || {}),
                autoAccept: !qolPrefs.autoAccept,
              },
            }
          : {
              ...qolPrefs,
              [key]: !qolPrefs[key],
            };
    setQolPrefs(next);
    try {
      const saved = await saveQoLPreferences(next);
      setQolPrefs(saved);
    } catch (err) {
      setQolPrefs(prev);
      showToast('Automation Sync Failed', errorMessage(err, 'Could not update quick control.'), 'error');
    } finally {
      setSavingControl('');
    }
  };

  const handleSaveCurrentSession = async () => {
    if (savingSession) return;
    setSavingSession(true);
    try {
      await captureSavedLogin(false);
      await loadHomeData();
      await onRefreshSnapshot().catch(() => undefined);
      showToast('Riot Login Saved', 'Current Riot Client login saved for 1-click switching.', 'success');
    } catch (err) {
      if (errorCode(err) === 'login-not-persisted') {
        setConfirmation({
          open: true,
          title: "'Stay signed in' Required in Riot Client",
          message:
            "Riot Client was signed in without 'Stay signed in' checked under the password field. Riot did not generate a persistent session token on disk.\n\nTo enable 1-click account switching:\n1. Open Riot Client and sign out.\n2. Sign back in with 'Stay signed in' CHECKED.\n3. Return here and click 'Save Current Login'.",
          actionLabel: 'Understood',
          danger: false,
          onConfirm: () => setConfirmation(null),
        });
      } else {
        showToast(
          'Could Not Save Riot Login',
          errorMessage(err, 'Keep Riot Client open and signed in, then try again.'),
          'error',
        );
      }
    } finally {
      setSavingSession(false);
    }
  };

  const isOnline = connected || lcuConnected;
  const phase = qol?.phase || leaguePhase || 'Disconnected';
  const phaseLower = phase.toLowerCase();
  const isMatchmaking = phaseLower === 'matchmaking';
  const isReadyCheck = phaseLower === 'readycheck';
  const isChampSelect = phaseLower === 'champselect';
  const isInGame = phaseLower === 'inprogress';
  const isEndOfGame = phaseLower === 'endofgame';
  const statusPillLabel = !isOnline
    ? 'Offline'
    : isReadyCheck
      ? 'Ready Check'
      : isMatchmaking
        ? 'In Queue'
        : isChampSelect
          ? 'Champ Select'
          : isInGame
            ? 'In Game'
            : isEndOfGame
              ? 'Post Game'
              : 'Ready to Queue';

  const [namePart, tagPart] = riotID.includes('#')
    ? [riotID.slice(0, riotID.indexOf('#')), riotID.slice(riotID.indexOf('#'))]
    : [riotID, ''];

  const quickControls = [
    {
      key: 'autoAccept' as const,
      label: 'Auto-Accept',
      detail: 'Ready checks',
      checked: Boolean(qolPrefs.autoAccept),
    },
    {
      key: 'autoPick' as const,
      label: 'Auto-Pick',
      detail: 'Draft rules',
      checked: Boolean(qolPrefs.playFlow?.autoPick),
    },
    {
      key: 'autoClaimRewards' as const,
      label: 'Claim Rewards',
      detail: 'Pass & milestones',
      checked: Boolean(qolPrefs.autoClaimRewards),
    },
    {
      key: 'grindMode' as const,
      label: 'Grind Mode',
      detail: 'Full session cycle',
      checked: Boolean(qolPrefs.grindMode),
    },
  ];

  const currencies = [
    { label: 'Blue Essence', short: 'BE', value: walletSummary.blueEssence, icon: '/league/blue-essence.svg', tone: 'text-sky-300', tint: 'from-sky-500/[0.13] to-sky-950/[0.08]' },
    { label: 'Riot Points', short: 'RP', value: walletSummary.riotPoints, icon: '/league/riot-points.svg', tone: 'text-[#f0d28b]', tint: 'from-[#c8aa6e]/[0.16] to-[#6b5323]/[0.06]' },
    { label: 'Orange Essence', short: 'OE', value: walletSummary.orangeEssence, icon: '/league/orange-essence.png', tone: 'text-amber-300', tint: 'from-orange-500/[0.14] to-amber-950/[0.06]' },
    { label: 'Mythic Essence', short: 'ME', value: walletSummary.mythicEssence, icon: '/league/mythic-essence.svg', tone: 'text-violet-300', tint: 'from-violet-500/[0.16] to-purple-950/[0.08]' },
  ];

  const heroPrimaryLabel = compactHeroButtonLabel(
    isOnline,
    isReadyCheck,
    acceptingMatch,
    isInGame,
    isChampSelect,
    isEndOfGame,
    launchStage,
  );

  const visibleRecentMatches = recentMatches.slice(0, 5);
  const quickLinks = !remoteClient && (
    <nav className="overview-links" aria-label="Quick access">
      {shortcuts(isOnline).map(({ tab, art, label, icon: Icon }) => (
        <button key={tab} type="button" className={`realm realm--${art}`} onClick={() => setActiveTab(tab)}>
          <Icon size={20} aria-hidden="true" />
          <span>{label} <ArrowRight size={16} aria-hidden="true" /></span>
        </button>
      ))}
    </nav>
  );

  return (
    <>
      {confirmation && <ConfirmModal action={confirmation} onClose={() => setConfirmation(null)} />}

      <div className="overview animate-fadeIn">
        {hasLoadedHome && loadingHome && <RefreshIndicator refreshing label="Syncing Home overview…" />}

        {remoteClient && (
          <div className="ro-panel px-4 py-2.5 flex items-center gap-3 border-cyan-400/25 text-xs">
            <Shield className="w-4 h-4 text-cyan-300 shrink-0" />
            <div className="min-w-0">
              <strong className="text-slate-50">Phone session connected · </strong>
              <span className="text-slate-400">Live League controls are routed through your paired RiftOps desktop.</span>
            </div>
          </div>
        )}

        <section className="launcher" aria-label="Game launcher">
          <img
            className="launcher-art"
            src={isOnline && activeSplashSrc ? activeSplashSrc : isOnline || selectedGame === 'lol' ? '/ambient/windguard.webp' : `/games/${selectedGame}.jpg`}
            onError={() => { if (isOnline && activeSplashSrc) setBgSplashIdx((prev) => prev + 1); }}
            alt=""
            fetchPriority="high"
          />
          <div className="launcher-copy">
            <div className="launcher-meta">
              <span title={snapshot.Detail || undefined}>
                <i className={isOnline ? 'is-connected' : ''} />
                {isOnline ? statusPillLabel : 'Client offline'}
              </span>
              {!isOnline && !remoteClient && (
                <div className="launcher-game-chip">
                  <GameSelector value={selectedGame} onChange={handleSetGame} disabled={!isIdle} />
                </div>
              )}
              {activeRegion && <span>{activeRegion}</span>}
              {((isOnline && honor?.honorLevel) || (!isOnline && activeProfile?.honor?.honorLevel)) ? (
                <span>
                  <ShieldCheck size={14} /> Honor {isOnline ? honor?.honorLevel : activeProfile?.honor?.honorLevel}
                </span>
              ) : null}
              {isOnline && challengeBadge && <span>{challengeBadge.percentile ? `Top ${challengeBadge.percentile.toFixed(1)}%` : (!streamerMode && challengeBadge.title) || challengeBadge.level}</span>}
            </div>
            {isOnline ? (
              <div className="launcher-player">
                <div className="launcher-avatar">
                  <ProfileAvatar
                    iconId={summoner?.profileIconId ?? connectedAccount?.profileIconId ?? activeProfile?.rank?.profileIconId}
                    version={version}
                    size={96}
                    fallback={<img src="/branding/rift-mark.svg" alt="" className="launcher-mark" />}
                    className="size-full rounded-full object-cover"
                    loading="eager"
                  />
                  {summoner?.summonerLevel && <span className="launcher-level">{summoner.summonerLevel}</span>}
                </div>
                <div className="min-w-0">
                  <h1 dir="auto">
                    {!hasLoadedHome && !profile ? <Skeleton width={180} height={32} /> : remoteClient ? (
                      <span className="block truncate">{namePart}{tagPart && <small>{tagPart}</small>}</span>
                    ) : (
                      <button type="button" className="launcher-name" title="Open accounts" onClick={() => setActiveTab('accounts')}>
                        <span className="truncate">{namePart}{tagPart && <small>{tagPart}</small>}</span>
                        <ChevronDown size={24} aria-hidden="true" />
                      </button>
                    )}
                  </h1>
                  {summoner && <div className="launcher-xp" dir="ltr">
                    <progress aria-label="Summoner level XP progress" value={summoner.percentCompleteForNext ?? 0} max={100} />
                    {summoner.percentCompleteForNext ?? 0}% XP
                  </div>}
                </div>
              </div>
            ) : remoteClient ? (
              <h1>League of Legends</h1>
            ) : (
              <div className="launcher-player">
                <div className="launcher-avatar is-offline">
                  <ProfileAvatar
                    iconId={activeProfile?.rank?.profileIconId}
                    version={version}
                    size={96}
                    fallback={<img src="/branding/rift-mark.svg" alt="" className="launcher-mark" />}
                    className="size-full rounded-full object-cover"
                    loading="eager"
                  />
                </div>
                <div className="min-w-0">
                  <h1 className="truncate" dir="auto">
                    {activeProfile ? namePart : (gameInfo?.label || 'League of Legends')}
                    {activeProfile && tagPart && <small>{tagPart}</small>}
                  </h1>
                  <div className="launcher-subrow">
                    <button className="launcher-account" type="button" onClick={() => setActiveTab('accounts')}>
                      <CircleUserRound size={15} />
                      <span className="truncate">{activeProfile ? 'Switch account' : 'Choose account'}</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="launcher-actions">
              {!isOnline && remoteClient ? (
                <span>Launch League on your paired desktop.</span>
              ) : !isOnline ? (
                <button
                  type="button"
                  onClick={() => handleLaunch()}
                  disabled={!isIdle || launchStage !== 'idle' || homeAction !== ''}
                  className="ro-btn-primary whitespace-nowrap cursor-pointer shrink-0"
                >
                  {launchStage !== 'idle' ? (
                    <RotateCcw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>{heroPrimaryLabel}</span>
                </button>
              ) : isReadyCheck ? (
                <button
                  type="button"
                  disabled={acceptingMatch}
                  aria-busy={acceptingMatch}
                  onClick={() => {
                    if (acceptingMatch) return;
                    setAcceptingMatch(true);
                    void lcuAutoAccept()
                      .then(() => showToast('Ready Check', 'Match accepted!', 'success'))
                      .catch((err) => showToast('Ready Check Failed', errorMessage(err, 'Could not accept ready check.'), 'error'))
                      .finally(() => setAcceptingMatch(false));
                  }}
                  className="ro-btn-primary whitespace-nowrap cursor-pointer disabled:opacity-60 shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{heroPrimaryLabel}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab(isInGame ? 'live' : isEndOfGame ? 'history' : 'play')}
                  className="ro-btn-primary whitespace-nowrap cursor-pointer shrink-0"
                >
                  <Play className="fill-current" />
                  <span>{heroPrimaryLabel}</span>
                </button>
              )}

              {!remoteClient && (
                <button
                  type="button"
                  aria-label="Restart client"
                  onClick={handleRestart}
                  disabled={launchStage !== 'idle' || homeAction !== ''}
                  title={`Close Riot Client and ${gameInfo?.label || 'League of Legends'}, then start again`}
                  className="ro-btn-ghost h-8 px-3 text-xs whitespace-nowrap cursor-pointer shrink-0"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${launchStage !== 'idle' ? 'animate-spin' : ''}`} />
                  <span>{launchStage !== 'idle' ? 'Restarting…' : 'Restart'}</span>
                </button>
              )}

              {!remoteClient && !isOnline && !isIdle && (
                <button
                  type="button"
                  onClick={handleStop}
                  disabled={homeAction !== ''}
                  className="ro-btn-ghost h-8 px-3 text-xs whitespace-nowrap cursor-pointer shrink-0"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop</span>
                </button>
              )}

              {!remoteClient && connected && (
                <button
                  type="button"
                  onClick={() => void handleSaveCurrentSession()}
                  disabled={savingSession}
                  className="ro-btn-secondary h-8 px-3 text-xs text-cyan-200 whitespace-nowrap cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" />
                  <span>{savingSession ? 'Saving…' : 'Save Login'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void loadHomeData()}
                disabled={loadingHome}
                aria-busy={loadingHome}
                title="Refresh summoner overview"
                aria-label="Refresh summoner info"
                className="w-8 h-8 rounded-xl ro-subtile grid place-items-center text-slate-300 hover:text-slate-50 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingHome ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </section>

        <ClashBoard />

        {!remoteClient && proxySetup && !proxySetup.certificateReady && (
          <StateBanner
            kind="warning"
            compact
            title="Offline / Ghost Mode unavailable"
            message={
              proxySetup.bundled
                ? 'The trusted chat certificate expired, so Riot falls back to native online chat.'
                : 'No trusted local chat certificate is active yet, so Riot connects in native online chat.'
            }
            actionLabel="Set up Offline Mode"
            onAction={() => (onOpenProxySettings ? onOpenProxySettings() : setActiveTab('settings'))}
          />
        )}

        {!remoteClient && proxySetup?.certificateReady && isOnline && snapshot.ChatPort === 0 && (
          <StateBanner
            kind="info"
            compact
            title="Riot is in native chat mode"
            message="Trusted chat certificate is ready, but Riot started without the RiftOps proxy. Restart from RiftOps to activate Offline / Ghost Mode."
            actionLabel="Restart client"
            onAction={handleRestart}
          />
        )}

        {!remoteClient && proxySetup?.certificateReady && !(isOnline && snapshot.ChatPort === 0) && !snapshot.Enabled && snapshot.Status === 'offline' && (
          <StateBanner
            kind="info"
            compact
            title="Ghost Mode is paused"
            message="Your trusted chat certificate is ready, but Ghost Mode is currently toggled off."
            actionLabel="Turn on Ghost Mode"
            onAction={() => onToggleMasking?.(true)}
          />
        )}

        <div className="overview-stats">
          <div className="player-standing">
            <section className="overview-rank" aria-label="Ranked standing and recent form">
              <h2>{soloDisplay.queueLabel === 'RANKED FLEX' ? 'Flex' : 'Solo / Duo'}</h2>
              {isOnline || activeProfile?.rank ? (
                <div className="rank-summary">
                  <img className="rank-crest" src={`/league/ranks/${soloDisplay.tierLower}.png`} alt=""
                    onError={(event) => { event.currentTarget.src = '/league/ranks/unranked.png'; }} />
                  <strong>{soloDisplay.tierLabel}</strong>
                  {soloDisplay.lpLabel && <span dir="ltr">{soloDisplay.lpLabel}</span>}
                  {soloDisplay.tierLower !== 'unranked' && (
                    <progress aria-label="Ranked LP progress" max={100} value={soloDisplay.lpProgress} />
                  )}
                  {soloDisplay.winrate !== null && (
                    <div className="rank-record">
                      <span dir="ltr">{soloDisplay.wins}W {soloDisplay.losses}L</span><span dir="ltr">{soloDisplay.winrate}% WR</span>
                    </div>
                  )}
                  {flexDisplay && soloDisplay.queueLabel === 'RANKED SOLO / DUO' && (
                    <small>Flex · {flexDisplay.tierLabel} · {flexDisplay.lpLabel}</small>
                  )}
                  {!isOnline && <small>Last saved rank</small>}
                  {!isOnline && activeProfile?.currencies && (
                    <small>{Number(activeProfile.currencies.blueEssence || 0).toLocaleString()} BE · {Number(activeProfile.currencies.rp || 0).toLocaleString()} RP · {Number(activeProfile.currencies.orangeEssence || 0).toLocaleString()} OE</small>
                  )}
                </div>
              ) : (
                <div className="rank-placeholder">
                  <Trophy aria-hidden="true" size={38} />
                  <p>Connect League to see your rank and recent form.</p>
                </div>
              )}
            </section>
            {!remoteClient && (
              <section className="overview-switches" aria-label="Quick Automations Controls">
                {quickControls.map((ctrl) => {
                  const Icon = { autoAccept: Zap, autoPick: Swords, autoClaimRewards: Award, grindMode: RotateCcw }[ctrl.key];
                  return (
                    <button key={ctrl.key} type="button" role="switch" title={ctrl.detail}
                      aria-checked={ctrl.checked} disabled={!!savingControl}
                      onClick={() => void handleToggleQuickControl(ctrl.key)}>
                      <Icon size={18} /><span>{ctrl.label}</span><i aria-hidden="true" />
                    </button>
                  );
                })}
                <button type="button" role="switch" aria-checked={snapshot.Enabled} disabled={homeAction !== ''}
                  onClick={() => onToggleMasking?.(!snapshot.Enabled)}>
                  <Ghost size={18} /><span>Ghost Mode</span><i aria-hidden="true" />
                </button>
                <button type="button" className="rank-history" onClick={() => setActiveTab('qol')}>Manage automations <ArrowRight size={14}/></button>
              </section>
            )}
          </div>
          <div className="player-activity">
            {remoteClient && <PhoneCompanionPanel showToast={(message, type = 'info') => showToast('League Client', message, type)} />}
            {isOnline && (
              <section className="match-ledger" aria-label="Recent Match Performance">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h2>Recent Matches</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer"
                  >
                    Full History →
                  </button>
                </div>

                {visibleRecentMatches.some((match) => localHistoryParticipant(match, summoner?.puuid)) ? (
                  <div className="match-list">
                    {sectionErrors.history && (
                      <StateBanner
                        kind="partial-error"
                        compact
                        message={sectionErrors.history}
                        actionLabel="Retry"
                        onAction={() => void loadHomeData()}
                      />
                    )}
                    {visibleRecentMatches.map((m, idx) => {
                      const localParticipant = localHistoryParticipant(m, summoner?.puuid);
                      if (!localParticipant) return null;
                      const stats = localParticipant.stats || localParticipant;
                      const statsRec = asRecord(stats);
                      const outcome = matchOutcome(localParticipant);
                      const champId = localParticipant.championId || 0;
                      const champName = championNames[champId] || `Champion ${champId}`;
                      const queueName = formatKnownQueue(Number(m.queueId) || 0, String(m.gameMode || ''), 'Match');
                      const kills = stats.kills ?? 0;
                      const deaths = stats.deaths ?? 0;
                      const assists = stats.assists ?? 0;
                      const kdaRatio = deaths === 0 ? 'Perfect' : `${((kills + assists) / deaths).toFixed(1)} KDA`;
                      const matchTime = timeAgo(Number(m.gameCreation || m.gameStartTimestamp) || 0);
                      const durationSec = Number(m.gameDuration || 0);
                      const durationMins = durationSec > 0 ? Math.floor(durationSec / 60) : 0;
                      const cs = Number(statsRec.totalMinionsKilled ?? 0) + Number(statsRec.neutralMinionsKilled ?? 0);
                      const csPerMin = durationSec > 60 && cs > 0 ? (cs / (durationSec / 60)).toFixed(1) : null;
                      const itemIds = [
                        statsRec.item0,
                        statsRec.item1,
                        statsRec.item2,
                        statsRec.item3,
                        statsRec.item4,
                        statsRec.item5,
                      ].map(Number);

                      return (
                        <details className="match-line" key={String(m.gameId || idx)}>
                          <summary>
                            <span className="match-portrait">
                              <SafeImage src={`/lol-game-data/assets/v1/champion-icons/${champId}.png`}
                                alt={champName} width={68} height={52} loading="lazy"
                                className="w-full h-full object-cover"
                                fallback={<span>{champName.slice(0, 2).toUpperCase()}</span>} />
                            </span>
                            <span className="match-result" data-outcome={outcome}>
                              <strong>{outcome === 'win' ? 'Victory' : outcome === 'loss' ? 'Defeat' : 'Match'}</strong>
                              <small className="truncate">{queueName}</small>
                            </span>
                            <span dir="ltr" className="match-score">{kills} / {deaths} / {assists}</span>
                            <time dir="ltr">{durationSec > 0 ? `${durationMins}:${String(Math.floor(durationSec % 60)).padStart(2, '0')}` : '—'}</time>
                            <ChevronRight size={18} aria-hidden="true" />
                          </summary>
                          <div className="match-breakdown">
                            <span>{champName} · {kdaRatio}{cs > 0 ? ` · ${cs} CS${csPerMin ? ` (${csPerMin}/m)` : ''}` : ''}{matchTime && ` · ${matchTime}`}</span>
                            <div className="flex gap-1" aria-label="Match build items">
                              {itemIds.map((id, itemIdx) => {
                                const item = itemCatalog[id];
                                return item?.icon ? <SafeImage key={itemIdx} src={item.icon} alt={item.name}
                                  title={item.name} width={26} height={26} loading="lazy" className="rounded" /> : null;
                              })}
                            </div>
                          </div>
                        </details>
                      );
                    })}
                  </div>
                ) : !hasLoadedHome && connected ? (
                  <SkeletonRowList count={3} />
                ) : sectionErrors.history ? (
                  <StateBanner
                    kind="partial-error"
                    message={sectionErrors.history}
                    actionLabel="Retry"
                    onAction={() => void loadHomeData()}
                  />
                ) : (
                  <EmptyState
                    size="compact"
                    icon={History}
                    title={connected ? 'No recent games found' : 'League Client offline'}
                    description={
                      connected
                        ? 'Play a match or open full history to check Riot API records.'
                        : 'Connect League Client to review recent match performance.'
                    }
                    action={
                      <button type="button" onClick={() => setActiveTab('history')} className="ro-btn-ghost h-8 px-3 text-xs cursor-pointer">
                        Full History
                      </button>
                    }
                  />
                )}
              </section>
            )}
            {!isOnline && !remoteClient && (
              <section className="ro-panel p-4 space-y-3" aria-label="Saved Accounts Launchpad">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2>Saved accounts</h2>
                    {profiles.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-white/[0.05] text-[11px] font-semibold text-slate-300 tabular-nums">
                        {profiles.length}
                      </span>
                    )}
                  </div>
                  {profiles.length > 0 && <button type="button" onClick={() => setActiveTab('accounts')} className="text-sm font-semibold text-cyan-300 cursor-pointer">Manage all →</button>}
                </div>

                {profiles.length > 0 ? (
                  <div className="overview-accounts-grid">
                    {profiles.slice(0, 3).map((prof) => {
                      const isCurrent = prof.id === activeProfile?.id;
                      const rankStr = prof.rank?.solo ? accountRankLabel(prof.rank.solo) : 'Unranked';
                      const tierLow = prof.rank?.solo?.tier ? prof.rank.solo.tier.toLowerCase() : 'unranked';
                      const displayName = streamerMode ? 'Private profile' : (prof.name || prof.riotId || 'Saved Account');
                      const reg = normalizeRegionLabel(prof.region);
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() => setActiveTab('accounts')}
                          className={`overview-account-tile ${isCurrent ? 'is-active' : ''}`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-black border border-white/15 shrink-0">
                              <ProfileAvatar
                                iconId={prof.rank?.profileIconId}
                                version={version}
                                size={40}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0 text-left">
                              <div className="flex items-center gap-1.5">
                                <strong className="text-xs font-bold text-slate-50 truncate">{displayName}</strong>
                                {isCurrent && (
                                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-[11px] font-semibold text-cyan-200 shrink-0">
                                    Selected
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate mt-0.5 tabular-nums">
                                {reg && <span>{reg}</span>}
                                {reg && <span>·</span>}
                                <span className="truncate">{rankStr}</span>
                              </div>
                            </div>
                          </div>
                          <img
                            src={`/league/ranks/${tierLow}.png`}
                            alt=""
                            className="w-7 h-7 object-contain shrink-0 opacity-90"
                            onError={(e) => {
                              e.currentTarget.src = '/league/ranks/unranked.png';
                            }}
                          />
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="empty-accounts">
                    <span>Save your Riot login to switch accounts before launching.</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('accounts')}
                      className="ro-btn-secondary h-8 px-3 text-xs shrink-0"
                    >
                      Open accounts →
                    </button>
                  </div>
                )}
              </section>
            )}

            {!isOnline && quickLinks}
            {isOnline && recentForm.outcomes.length > 0 && (
              <div className="recent-record">
                <span>Recent form</span>
                {recentForm.outcomes.map((outcome, i) => <b data-result={outcome} key={i}>{outcome}</b>)}
                <span dir="ltr">{recentForm.winrate}% wins · {recentForm.avgKda} KDA</span>
              </div>
            )}
          </div>
        </div>
        {isOnline && quickLinks}

        {isOnline && (
          <div className="overview-widgets">
          <section className="ro-panel p-4 flex flex-col justify-between gap-3" aria-label="Top Champions Mastery">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-cyan-400" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-50">Top Champions</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('progress')}
                className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                View Mastery →
              </button>
            </div>

            {topMastery.length > 0 ? (
              <div className="space-y-2 flex-1 flex flex-col justify-center">
                {topMastery.map((entry) => {
                  const name = championNames[entry.championId] || `Champion ${entry.championId}`;
                  const isSGrade = /^S/i.test(entry.highestGrade || '');
                  return (
                    <div
                      key={entry.championId}
                      className="relative overflow-hidden px-3 py-2.5 rounded-xl bg-white/[0.03] flex items-center justify-between gap-2.5"
                    >
                      <img
                        src={`/lol-game-data/assets/v1/champion-splashes/${entry.championId}/${entry.championId * 1000}.jpg`}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        className="pointer-events-none absolute inset-y-0 right-0 w-[68%] h-full object-cover object-[center_20%] opacity-25 [mask-image:linear-gradient(to_left,black_30%,transparent)]"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                      <div className="relative flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-lg overflow-hidden bg-[#0b0d18] shrink-0 shadow-[0_0_0_1px_rgba(200,170,110,0.38)]">
                          <SafeImage
                            src={`/lol-game-data/assets/v1/champion-icons/${entry.championId}.png`}
                            alt={name}
                            width={36}
                            height={36}
                            loading="lazy"
                            className="w-full h-full object-cover"
                            fallback={
                              <span className="w-full h-full grid place-items-center text-[11px] font-bold text-[#e8c97a]">
                                {name.slice(0, 2).toUpperCase()}
                              </span>
                            }
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-slate-50 truncate">{name}</div>
                          <div className="text-[11px] text-[#d6c293] tabular-nums">
                            {formatCompactPoints(entry.points)} pts
                          </div>
                        </div>
                      </div>

                      <div className="relative flex items-center gap-1.5 shrink-0 tabular-nums">
                        {entry.highestGrade && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold ${
                              isSGrade
                                ? 'bg-[#c8aa6e]/25 text-[#f0d28b]'
                                : 'bg-white/[0.09] text-slate-200'
                            }`}
                          >
                            {entry.highestGrade}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-black/55 text-[11px] font-bold text-slate-100">
                          Lv {entry.level}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : !hasLoadedHome && connected ? (
              <SkeletonRowList count={3} />
            ) : (
              <div className="flex-1 grid place-items-center py-4 text-center text-xs text-slate-400">
                {connected ? 'No champion mastery data returned yet.' : 'Connect League Client to sync champion mastery.'}
              </div>
            )}
          </section>

          <section className="ro-panel p-4 flex flex-col justify-between gap-3" aria-label="Wallet and Loot Summary">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gem className="w-4 h-4 text-cyan-400" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-50">Wallet &amp; Loot</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('loot')}
                className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                Workshop →
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 flex-1">
              {currencies.map((cur) => (
                <div
                  key={cur.short}
                  className={`px-3 py-2.5 rounded-xl bg-gradient-to-br ${cur.tint} flex items-center gap-2.5 min-w-0`}
                >
                  <SafeImage
                    src={cur.icon}
                    alt={cur.label}
                    width={24}
                    height={24}
                    className="w-6 h-6 object-contain shrink-0 drop-shadow-[0_2px_8px_rgba(0,0,0,0.55)]"
                    fallback={<span className={`text-[11px] font-bold ${cur.tone}`}>{cur.short}</span>}
                  />
                  <div className="min-w-0">
                    <div className={`text-[13px] font-bold tabular-nums truncate ${cur.tone}`}>
                      {cur.value === null ? '—' : cur.value.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-slate-300/80 font-medium">{cur.short}</div>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('loot')}
              className="w-full px-3 py-1.5 rounded-lg bg-cyan-500/12 hover:bg-cyan-500/20 border border-cyan-400/25 flex items-center justify-between text-[11px] font-semibold text-cyan-200 transition-colors cursor-pointer"
            >
              <span className="tabular-nums truncate">
                {walletSummary.affordableUpgrades > 0
                  ? `${walletSummary.affordableUpgrades} craftable upgrades ready`
                  : walletSummary.craftableMaterials > 0
                    ? `${walletSummary.craftableMaterials} loot materials ready`
                    : 'Open Hextech Loot'}
              </span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          </section>

          </div>
        )}

        {isOnline && (
          <div className="overview-extras">
            <section className="ro-panel p-5 flex-1 flex flex-col justify-between gap-3" aria-label="Missions Spotlight">
                <div className="space-y-3 flex-1 flex flex-col">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Award className="w-4 h-4 text-cyan-400" />
                      <h2 className="text-sm font-semibold tracking-tight uppercase text-[#f8fafc]">Missions</h2>
                      {pendingGrantsCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[11px] font-semibold text-emerald-300 tabular-nums">
                          {pendingGrantsCount} Claimable
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('progress')}
                      className="text-xs font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer"
                    >
                      View All →
                    </button>
                  </div>

                  {prioritizedMissions.length > 0 ? (
                    <div className="space-y-2 flex-1 flex flex-col justify-center">
                      {sectionErrors.missions && (
                        <StateBanner
                          kind="partial-error"
                          compact
                          message={sectionErrors.missions}
                          actionLabel="Retry"
                          onAction={() => void loadHomeData()}
                        />
                      )}
                      {prioritizedMissions.map(({ mission: m, current, goal, ratio, readyToClaim }, idx) => {
                        const missionLabelText = cleanMissionText(
                          m.title || m.description || m.helperText,
                          'League Mission',
                        );
                        const rewardVis = resolveMissionRewardVisual(m.rewards?.[0]);

                        return (
                          <div
                            key={m.id || idx}
                            className={`px-3 py-2.5 rounded-xl space-y-1.5 transition-colors ${
                              readyToClaim
                                ? 'bg-emerald-500/[0.10]'
                                : 'bg-white/[0.032]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-[#f8fafc] truncate">{missionLabelText}</span>
                              {readyToClaim ? (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-[11px] font-semibold text-emerald-300 shrink-0">
                                  Ready to Claim
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-[11px] font-semibold text-cyan-200 tabular-nums shrink-0">
                                  {ratio}%
                                </span>
                              )}
                            </div>

                            <div
                              className="h-1.5 rounded-full bg-white/10 overflow-hidden"
                              role="progressbar"
                              aria-label={missionLabelText}
                              aria-valuenow={ratio}
                              aria-valuemin={0}
                              aria-valuemax={100}
                            >
                              <div
                                className={`h-full rounded-full ${
                                  readyToClaim
                                    ? 'bg-gradient-to-r from-emerald-400 to-teal-400'
                                    : 'bg-gradient-to-r from-cyan-500 to-blue-500'
                                }`}
                                style={{ width: `${Math.max(ratio > 0 ? 4 : 0, ratio)}%` }}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                              <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium truncate">
                                {rewardVis.iconSrc ? (
                                  <SafeImage
                                    src={rewardVis.iconSrc}
                                    alt=""
                                    width={14}
                                    height={14}
                                    className="w-3.5 h-3.5 object-contain shrink-0"
                                    fallback={<Sparkles className="w-3 h-3 text-cyan-300 shrink-0" />}
                                  />
                                ) : (
                                  <Sparkles className="w-3 h-3 text-cyan-300 shrink-0" />
                                )}
                                <span>{rewardVis.label}</span>
                              </span>
                              <span className="tabular-nums shrink-0">
                                {current}/{goal}
                                {m.endAt
                                  ? ` · ${new Date(m.endAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}`
                                  : ''}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : !hasLoadedHome && connected ? (
                    <SkeletonRowList count={3} />
                  ) : sectionErrors.missions ? (
                    <StateBanner
                      kind="partial-error"
                      message={sectionErrors.missions}
                      actionLabel="Retry"
                      onAction={() => void loadHomeData()}
                    />
                  ) : (
                    <EmptyState
                      size="compact"
                      icon={Award}
                      title={connected ? 'No active missions' : 'Missions waiting for League'}
                      description={
                        connected
                          ? 'All active missions are complete or none are assigned right now.'
                          : 'Connect League Client to track active objectives.'
                      }
                    />
                  )}
                </div>

                {/* Slim 1-line Online Friends stack — ONLY rendered when onlineFriends.length > 0 */}
                {onlineFriends.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('social')}
                    className="pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-xs hover:text-slate-100 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="flex items-center -space-x-1.5 shrink-0">
                        {onlineFriends.slice(0, 5).map((f, idx) => (
                          <div
                            key={f.id || f.puuid || idx}
                            title={friendName(f, streamerMode)}
                            className="w-6 h-6 rounded-full overflow-hidden bg-[#0b0d18] border border-[#0b0d18] ring-1 ring-emerald-400/60"
                          >
                            <ProfileAvatar
                              iconId={f.profileIconId}
                              version={version}
                              size={24}
                              className="w-full h-full object-cover"
                              fallback={
                                <span className="w-full h-full grid place-items-center text-[11px] text-slate-300">
                                  <CircleUserRound className="w-3.5 h-3.5" />
                                </span>
                              }
                            />
                          </div>
                        ))}
                      </div>
                      <span className="text-slate-300 font-medium truncate">
                        <Swords className="w-3 h-3 inline mr-1 text-emerald-400" />
                        {onlineFriends.length} Online Now
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-cyan-400 shrink-0">Social →</span>
                  </button>
                )}
              </section>
          </div>
        )}
      </div>
    </>
  );
}
