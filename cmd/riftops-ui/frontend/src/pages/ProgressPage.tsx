import { runReviewedOperation } from '../lib/reviewedOperation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  CalendarClock,
  Check,
  ChevronRight,
  Clock3,
  Gem,
  Info,
  RefreshCw,
  Search,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  acknowledgeProgressMastery,
  fetchLeagueLoadouts,
  fetchProgressMastery,
  fetchProgressMissions,
  fetchProgressRewards,
  invalidateCachedJSON,
  peekCachedJSON,
  previewExpandedReviewedOperation,
  type ProgressMastery,
  type ProgressMissions,
  type ProgressRewards,
} from '../api';
import { cleanMissionText, isActiveMissionStatus, isDisplayableMission } from '../lib/apexTelemetry';
import { championName, loadLeagueCatalog, resolveMissionRewardVisual, resolveRewardDisplay, type LeagueCatalog } from '../lib/leagueCatalog';
import ReviewOperationModal, { type ReviewOperationData } from '../components/ReviewOperationModal';
import { useLCUConnection } from '../context/lcuConnectionContext';
import GlassSelect from '../components/GlassSelect';
import PageHeader from '../components/PageHeader';
import { SafeImage, StatusBadge } from '../components/DesignPrimitives';
import { OfflineStandby, RefreshIndicator, SkeletonKpiStrip, SkeletonRowList, StateBanner, StatePanel } from '../components/StatePrimitives';
import { errorMessage } from '../lib/errors';

type Feedback = { tone: 'success' | 'error'; message: string } | null;
type ChampionCatalog = LeagueCatalog['champions'];
type DynamicRecord = Record<string, unknown>;

function rec(value: unknown): DynamicRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as DynamicRecord) : {};
}

function readNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function text(value: unknown, fallback = ''): string {
  const result = String(value ?? '').trim();
  return result || fallback;
}

function missionProgress(objective: DynamicRecord): { current: number; goal: number } {
  const current = readNumber(objective.current ?? objective.progress ?? objective.currentProgress ?? objective.value);
  const goal = readNumber(objective.goal ?? objective.target ?? objective.total ?? objective.max);
  return { current, goal };
}

function missionLabel(objective: DynamicRecord): string {
  return cleanMissionText(objective.label ?? objective.description ?? objective.name, 'Objective');
}

function formatDate(value: unknown, fallback = 'Date unavailable'): string {
  const raw = text(value);
  if (!raw) return fallback;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatPlayedAt(value: unknown): string {
  const timestamp = readNumber(value);
  if (!timestamp) return 'No recent match';
  const date = new Date(timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp);
  return Number.isNaN(date.getTime()) ? 'No recent match' : `Last played ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

function rewardID(reward: DynamicRecord, index: number): string {
  return text(reward.id ?? reward.rewardId ?? reward.itemId, `reward-${index + 1}`);
}

function grantID(grant: DynamicRecord): string {
  return text(grant.id ?? rec(grant.info).id);
}

function rewardList(grant: DynamicRecord): DynamicRecord[] {
  const rewardGroup = rec(grant.rewardGroup);
  if (Array.isArray(grant.rewards)) return grant.rewards as DynamicRecord[];
  return Array.isArray(rewardGroup.rewards) ? (rewardGroup.rewards as DynamicRecord[]) : [];
}

function rewardLimits(grant: DynamicRecord, count: number): { minimum: number; maximum: number } {
  const strategyConfig = rec(rec(grant.rewardGroup).selectionStrategyConfig);
  const minimum = Math.max(1, readNumber(grant.minimumSelections ?? strategyConfig.minSelectionsAllowed, 1));
  const maximum = Math.max(minimum, readNumber(grant.maximumSelections ?? strategyConfig.maxSelectionsAllowed, count || minimum));
  return { minimum, maximum };
}

function selectedForGrant(grant: DynamicRecord, selectedRewards: Record<string, string[]>): string[] {
  const id = grantID(grant);
  if (Object.prototype.hasOwnProperty.call(selectedRewards, id)) return selectedRewards[id];
  return Array.isArray(grant.selectedIds) ? grant.selectedIds.map(String) : [];
}

function ChampionPortrait({ id, name }: { id: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !id) return <span className="progress-champion-card__portrait progress-champion-card__portrait--fallback" aria-hidden="true">{name.slice(0, 2).toUpperCase()}</span>;
  return <img className="progress-champion-card__portrait" src={`/lol-game-data/assets/v1/champion-icons/${encodeURIComponent(id)}.png`} alt="" width="42" height="42" loading="lazy" onError={() => setFailed(true)} />;
}

function SummaryStat({ label, value, detail, accent = false }: { label: string; value: string; detail: string; accent?: boolean }) {
  const tone =
    /mastery/i.test(label) ? 'text-[#f0d28b]'
    : /pending|reward/i.test(label) && accent ? 'text-emerald-300'
    : /mission/i.test(label) ? 'text-sky-300'
    : accent ? 'text-[#c9b6ff]' : 'text-slate-100';
  return (
    <div className="progress-summary__item">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

type MissionCategoryKey = 'all' | 'claimable' | 'daily' | 'event' | 'mastery' | 'classic';

function classifyMission(mission: DynamicRecord): {
  category: Exclude<MissionCategoryKey, 'all' | 'claimable'>;
  readyToClaim: boolean;
  isComplete: boolean;
} {
  const statusUpper = text(mission.status).toUpperCase();
  const seriesLower = text(mission.seriesName).toLowerCase();
  const typeLower = text(mission.missionType).toLowerCase();
  const titleLower = text(mission.title).toLowerCase();
  const descLower = text(mission.description).toLowerCase();
  const locs = Array.isArray(mission.locations) ? mission.locations.map((l) => String(l).toLowerCase()).join(' ') : '';
  const rewardArr = Array.isArray(mission.rewards) ? (mission.rewards as DynamicRecord[]) : [];
  const rewardText = rewardArr.map((r) => `${text(r.description)} ${text(r.type)}`).join(' ').toLowerCase();

  const objectives = Array.isArray(mission.objectives) ? (mission.objectives as DynamicRecord[]) : [];
  const allObjectivesFull =
    objectives.length > 0 &&
    objectives.every((obj) => {
      const p = missionProgress(obj);
      return p.goal > 0 && p.current >= p.goal;
    });
  const unfulfilledReward = rewardArr.some((r) => r.fulfilled === false);
  const isComplete = statusUpper === 'COMPLETED';
  const readyToClaim =
    !isComplete &&
    (allObjectivesFull || statusUpper.includes('REWARD') || statusUpper.includes('CLAIM') || (allObjectivesFull && unfulfilledReward));

  if (seriesLower.includes('daily') || locs.includes('daily') || typeLower.includes('daily') || titleLower.includes('first win') || titleLower.includes('daily')) {
    return { category: 'daily', readyToClaim, isComplete };
  }
  if (titleLower.includes('mastery') || descLower.includes('mastery') || locs.includes('mastery') || seriesLower.includes('mastery')) {
    return { category: 'mastery', readyToClaim, isComplete };
  }
  if (
    rewardText.includes('bxp') ||
    rewardText.includes('progression') ||
    titleLower.includes('act ') ||
    seriesLower.includes('event') ||
    seriesLower.includes('pass')
  ) {
    return { category: 'event', readyToClaim, isComplete };
  }
  return { category: 'classic', readyToClaim, isComplete };
}

function formatExpiryCountdown(value: unknown): string {
  const rawNum = Number(value);
  const ts = Number.isFinite(rawNum) && rawNum > 0
    ? (rawNum < 10_000_000_000 ? rawNum * 1000 : rawNum)
    : Date.parse(String(value ?? ''));
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return 'Ended';
  const days = Math.floor(diffMs / 86_400_000);
  if (days >= 180) {
    return `Ends ${new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
  }
  if (days >= 14) {
    return `Ends ${new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
  }
  if (days >= 1) return `Ends in ${days}d`;
  const hours = Math.max(1, Math.floor(diffMs / 3_600_000));
  return `Ends in ${hours}h`;
}

const CATEGORY_META: Record<Exclude<MissionCategoryKey, 'all'>, { label: string; badgeClass: string; wash: string; iconClass: string }> = {
  claimable: { label: 'Ready to Claim', badgeClass: 'bg-emerald-500/18 text-emerald-300', wash: 'bg-gradient-to-br from-emerald-500/[0.12] to-transparent', iconClass: 'text-emerald-300' },
  daily: { label: 'Daily', badgeClass: 'bg-sky-500/16 text-sky-300', wash: 'bg-gradient-to-br from-sky-500/[0.08] to-transparent', iconClass: 'text-sky-300' },
  event: { label: 'Event', badgeClass: 'bg-blue-500/18 text-blue-200', wash: 'bg-gradient-to-br from-blue-500/[0.09] to-transparent', iconClass: 'text-blue-300' },
  mastery: { label: 'Mastery', badgeClass: 'bg-[#c8aa6e]/20 text-[#f0d28b]', wash: 'bg-gradient-to-br from-[#c8aa6e]/[0.10] to-transparent', iconClass: 'text-[#f0d28b]' },
  classic: { label: 'Classic', badgeClass: 'bg-amber-500/15 text-amber-200', wash: 'bg-gradient-to-br from-amber-500/[0.07] to-transparent', iconClass: 'text-amber-300' },
};

function MissionRow({ mission }: { mission: DynamicRecord }) {
  const objectives = Array.isArray(mission.objectives) ? (mission.objectives as DynamicRecord[]).slice(0, 3) : [];
  const rewards = Array.isArray(mission.rewards) ? (mission.rewards as DynamicRecord[]) : [];
  const primaryReward = resolveMissionRewardVisual(rewards[0]);
  const { category, readyToClaim, isComplete } = classifyMission(mission);
  const expiryText = formatExpiryCountdown(mission.endAt);
  const titleText = cleanMissionText(
    mission.title || mission.description || mission.helperText || primaryReward.label,
    'League Mission',
  );
  const subtitleText = cleanMissionText(mission.description || mission.helperText, 'Complete the objective in League.');
  const showSubtitle = subtitleText && subtitleText.toLowerCase() !== titleText.toLowerCase();
  const missionIconSrc = text(mission.iconUrl) || primaryReward.iconSrc;

  return (
    <article
      className={`ro-glass-panel p-4 flex flex-col justify-between gap-3.5 h-full transition-colors ${
        readyToClaim
          ? CATEGORY_META.claimable.wash
          : isComplete
            ? 'opacity-75'
            : `${CATEGORY_META[category].wash} hover:bg-white/[0.05]`
      }`}
    >
      <div className="space-y-3">
        {/* Card Heading + Icon Tile */}
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/[0.05] grid place-items-center shrink-0 overflow-hidden p-1.5">
            {missionIconSrc ? (
              <SafeImage
                src={missionIconSrc}
                alt=""
                width={28}
                height={28}
                loading="lazy"
                className="w-full h-full object-contain"
                fallback={
                  category === 'daily'
                    ? <CalendarClock className={`w-4 h-4 ${CATEGORY_META[readyToClaim ? 'claimable' : category].iconClass}`} />
                    : category === 'mastery'
                      ? <Award className={`w-4 h-4 ${CATEGORY_META[readyToClaim ? 'claimable' : category].iconClass}`} />
                      : <Sparkles className={`w-4 h-4 ${CATEGORY_META[readyToClaim ? 'claimable' : category].iconClass}`} />
                }
              />
            ) : category === 'daily' ? (
              <CalendarClock className={`w-4 h-4 ${CATEGORY_META[readyToClaim ? 'claimable' : category].iconClass}`} />
            ) : category === 'mastery' ? (
              <Award className={`w-4 h-4 ${CATEGORY_META[readyToClaim ? 'claimable' : category].iconClass}`} />
            ) : (
              <Sparkles className={`w-4 h-4 ${CATEGORY_META[readyToClaim ? 'claimable' : category].iconClass}`} />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <strong className="text-[13px] font-semibold tracking-tight text-slate-50 leading-snug line-clamp-2">
                {titleText}
              </strong>
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 ${
                  readyToClaim
                    ? CATEGORY_META.claimable.badgeClass
                    : isComplete
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : CATEGORY_META[category].badgeClass
                }`}
              >
                {readyToClaim ? 'Ready' : isComplete ? 'Completed' : CATEGORY_META[category].label}
              </span>
            </div>
            {showSubtitle && (
              <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">{subtitleText}</p>
            )}
          </div>
        </div>

        {/* Objectives & Progress */}
        {objectives.length > 0 ? (
          <div className="space-y-2.5 pt-1">
            {objectives.map((objective, index) => {
              const progress = missionProgress(objective);
              const ratio = progress.goal > 0 ? Math.min(100, Math.round((progress.current / progress.goal) * 100)) : 0;
              return (
                <div key={text(objective.id, `${text(mission.id, 'mission')}-${index}`)} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-300 truncate">{missionLabel(objective)}</span>
                    <b className="text-slate-100 font-semibold tabular-nums shrink-0">
                      {progress.current.toLocaleString()}/{progress.goal ? progress.goal.toLocaleString() : '—'} · {ratio}%
                    </b>
                  </div>
                  <div
                    className="h-2 rounded-full bg-white/10 overflow-hidden"
                    role="progressbar"
                    aria-label={missionLabel(objective)}
                    aria-valuenow={ratio}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`h-full rounded-full ${
                        readyToClaim || isComplete
                          ? 'bg-gradient-to-r from-emerald-400 to-emerald-500'
                          : 'bg-gradient-to-r from-cyan-500 to-blue-500'
                      }`}
                      style={{ width: `${Math.max(ratio > 0 ? 4 : 0, ratio)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <span className="text-[11px] text-slate-400 block">No objective details supplied by League yet.</span>
        )}
      </div>

      {/* Reward Preview Chip + Expiry Footer */}
      <footer className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.045] text-slate-200 font-medium min-w-0">
          {primaryReward.iconSrc ? (
            <SafeImage
              src={primaryReward.iconSrc}
              alt=""
              width={14}
              height={14}
              loading="lazy"
              className="w-3.5 h-3.5 object-contain shrink-0"
              fallback={<Gem className="w-3 h-3 text-cyan-300 shrink-0" />}
            />
          ) : (
            <Gem className="w-3 h-3 text-cyan-300 shrink-0" />
          )}
          <span className="truncate">{primaryReward.label}</span>
        </div>

        {expiryText && (
          <span className="inline-flex items-center gap-1 text-slate-400 shrink-0 tabular-nums">
            <Clock3 className="w-3 h-3 text-cyan-300" aria-hidden="true" />
            {expiryText}
          </span>
        )}
      </footer>
    </article>
  );
}

function MasteryCard({ champion, catalog }: { champion: DynamicRecord; catalog: ChampionCatalog }) {
  const id = text(champion.championId);
  const name = championName(id, catalog);
  const sinceLevel = readNumber(champion.championPointsSinceLastLevel);
  const untilLevel = readNumber(champion.championPointsUntilNextLevel);
  const grade = text(champion.highestGrade);
  const progress = sinceLevel + untilLevel > 0 ? Math.min(100, (sinceLevel / (sinceLevel + untilLevel)) * 100) : 0;
  return <article className="progress-champion-card">
    <ChampionPortrait id={id} name={name} />
    <div className="progress-champion-card__body">
      <div className="progress-champion-card__title"><div><strong>{name}</strong><small>{formatPlayedAt(champion.lastPlayTime)}</small></div><span>Level {readNumber(champion.championLevel)}</span></div>
      <div className="progress-champion-card__points"><b>{readNumber(champion.championPoints).toLocaleString()}</b> points {grade ? <em>Grade {grade}</em> : null}</div>
      <span className="progress-objective__track" role="progressbar" aria-label={`${name} mastery progress`} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${progress}%` }} /></span>
      <small className="progress-champion-card__next">{untilLevel ? `${untilLevel.toLocaleString()} points to next level` : 'Level progress unavailable'}</small>
    </div>
  </article>;
}

function RewardIcon({ sources }: { sources: string[] }) {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [sources]);
  if (!sources[index]) return <Gem aria-hidden="true" />;
  return <img src={sources[index]} alt="" width="28" height="28" loading="lazy" onError={() => setIndex((current) => current + 1)} />;
}

function RewardChoice({ reward, index, active, disabled, catalog, onClick }: { reward: DynamicRecord; index: number; active: boolean; disabled: boolean; catalog: LeagueCatalog; onClick: () => void }) {
  const display = resolveRewardDisplay(reward, catalog.skins, catalog.champions, index);
  return <button type="button" className={`progress-reward-option${active ? ' is-selected' : ''}`} onClick={onClick} disabled={disabled} aria-pressed={active}>
    <span className="progress-reward-option__icon"><RewardIcon sources={display.iconSources} /></span>
    <span className="progress-reward-option__copy"><strong>{display.label}</strong><small>{display.detail}{text(reward.fulfillmentSource) ? ` · ${text(reward.fulfillmentSource)}` : ''}</small></span>
    <span className="progress-reward-option__check" aria-hidden="true">{active ? <Check /> : null}</span>
  </button>;
}

export default function ProgressPage({ remoteClient = false }: { remoteClient?: boolean }) {
  const { connected } = useLCUConnection();
  const [missions, setMissions] = useState<ProgressMissions | null>(() => peekCachedJSON<ProgressMissions>('/api/lcu/progress/missions')?.value ?? null);
  const [rewards, setRewards] = useState<ProgressRewards | null>(() => peekCachedJSON<ProgressRewards>('/api/lcu/progress/rewards?status=PENDING_SELECTION')?.value ?? null);
  const [mastery, setMastery] = useState<ProgressMastery | null>(() => peekCachedJSON<ProgressMastery>('/api/lcu/progress/mastery')?.value ?? null);
  const [catalog, setCatalog] = useState<LeagueCatalog>({ champions: {}, skins: {} });
  const [loadoutCount, setLoadoutCount] = useState(() => peekCachedJSON<{ items?: unknown[] }>('/api/lcu/loadouts?scope=account')?.value?.items?.length ?? 0);
  const [loading, setLoading] = useState(() => !peekCachedJSON('/api/lcu/progress/missions') && !peekCachedJSON('/api/lcu/progress/mastery'));
  const [error, setError] = useState('');
  const [sectionErrors, setSectionErrors] = useState<{ missions?: string; rewards?: string; mastery?: string }>({});
  const [busyAction, setBusyAction] = useState<'' | 'acknowledge' | 'review'>('');
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [selectedRewards, setSelectedRewards] = useState<Record<string, string[]>>({});
  const [review, setReview] = useState<ReviewOperationData | null>(null);
  const [masterySearch, setMasterySearch] = useState('');
  const [masterySort, setMasterySort] = useState<'points' | 'level' | 'closest' | 'recent'>('points');
  const [masteryLimit, setMasteryLimit] = useState(12);
  const [progressView, setProgressView] = useState<'missions' | 'mastery' | 'rewards'>('missions');
  const [missionFilter, setMissionFilter] = useState<'active' | 'all'>('active');
  const [missionCategory, setMissionCategory] = useState<MissionCategoryKey>('all');

  const refresh = useCallback(async (force = false) => {
    if (!connected) return;
    if (force) {
      invalidateCachedJSON('/api/lcu/progress');
      invalidateCachedJSON('/api/lcu/loadouts');
    }
    setLoading(true);
    setError('');
    const [missionResult, rewardResult, masteryResult, championResult] = await Promise.allSettled([
      fetchProgressMissions(),
      fetchProgressRewards(),
      fetchProgressMastery(),
      loadLeagueCatalog(),
    ]);
    const nextSectionErrors: { missions?: string; rewards?: string; mastery?: string } = {};
    if (missionResult.status === 'fulfilled') setMissions(missionResult.value);
    else nextSectionErrors.missions = errorMessage(missionResult.reason, 'Missions could not be loaded from League.');

    if (rewardResult.status === 'fulfilled') setRewards(rewardResult.value);
    else nextSectionErrors.rewards = errorMessage(rewardResult.reason, 'Pending rewards could not be loaded from League.');

    if (masteryResult.status === 'fulfilled') setMastery(masteryResult.value);
    else nextSectionErrors.mastery = errorMessage(masteryResult.reason, 'Champion mastery could not be loaded from League.');

    if (championResult.status === 'fulfilled') setCatalog(championResult.value);
    if (!remoteClient) {
      const loadouts = await fetchLeagueLoadouts().catch(() => null);
      if (Array.isArray(loadouts?.items)) setLoadoutCount(loadouts.items.length);
    }
    setSectionErrors(nextSectionErrors);
    if ([missionResult, rewardResult, masteryResult].every((result) => result.status === 'rejected')) setError('Progress endpoints are unavailable for this League patch.');
    setLoading(false);
  }, [connected, remoteClient]);

  useEffect(() => { void refresh(); }, [refresh]);

  const pendingRewards = useMemo(() => rewards?.grants?.filter((grant) => text(grant.status ?? rec(grant.info).status).toUpperCase() === 'PENDING_SELECTION') || [], [rewards]);
  const activeMissions = useMemo(
    () =>
      missions?.missions?.filter(
        (mission) => isDisplayableMission(mission) && isActiveMissionStatus(mission.status),
      ) || [],
    [missions],
  );
  const scopedMissions = useMemo(() => {
    const list = ((missions?.missions || []) as DynamicRecord[]).filter((mission) => isDisplayableMission(mission));
    const base = missionFilter === 'active' ? list.filter((mission) => isActiveMissionStatus(mission.status)) : list;
    return [...base].sort((a, b) => {
      const ca = classifyMission(a);
      const cb = classifyMission(b);
      if (ca.readyToClaim !== cb.readyToClaim) return ca.readyToClaim ? -1 : 1;
      if (ca.isComplete !== cb.isComplete) return ca.isComplete ? 1 : -1;
      return 0;
    });
  }, [missions, missionFilter]);

  const categoryCounts = useMemo(() => {
    const counts: Record<MissionCategoryKey, number> = {
      all: scopedMissions.length,
      claimable: 0,
      daily: 0,
      event: 0,
      mastery: 0,
      classic: 0,
    };
    for (const m of scopedMissions) {
      const info = classifyMission(m);
      if (info.readyToClaim) counts.claimable += 1;
      counts[info.category] += 1;
    }
    return counts;
  }, [scopedMissions]);

  const displayMissions = useMemo(() => {
    if (missionCategory === 'all') return scopedMissions;
    return scopedMissions.filter((m) => {
      const info = classifyMission(m);
      return missionCategory === 'claimable' ? info.readyToClaim : info.category === missionCategory;
    });
  }, [scopedMissions, missionCategory]);

  const filteredMastery = useMemo(() => {
    const list = mastery?.champions ? [...mastery.champions] : [];
    const searchLower = masterySearch.trim().toLowerCase();
    const filtered = searchLower
      ? list.filter((c) => {
          const id = text(c.championId);
          const name = championName(id, catalog.champions).toLowerCase();
          return name.includes(searchLower) || id.includes(searchLower);
        })
      : list;

    filtered.sort((a, b) => {
      if (masterySort === 'level') {
        const diff = readNumber(b.championLevel) - readNumber(a.championLevel);
        return diff !== 0 ? diff : readNumber(b.championPoints) - readNumber(a.championPoints);
      }
      if (masterySort === 'closest') {
        const untilA = readNumber(a.championPointsUntilNextLevel);
        const untilB = readNumber(b.championPointsUntilNextLevel);
        if (untilA > 0 && untilB > 0) return untilA - untilB;
        if (untilA > 0) return -1;
        if (untilB > 0) return 1;
        return readNumber(b.championPoints) - readNumber(a.championPoints);
      }
      if (masterySort === 'recent') {
        return readNumber(b.lastPlayTime) - readNumber(a.lastPlayTime);
      }
      return readNumber(b.championPoints) - readNumber(a.championPoints);
    });

    return filtered;
  }, [mastery, catalog.champions, masterySearch, masterySort]);

  const displayedMastery = useMemo(() => {
    return filteredMastery.slice(0, masteryLimit);
  }, [filteredMastery, masteryLimit]);

  const score = readNumber(mastery?.totalScore);

  const toggleReward = (grant: DynamicRecord, choiceID: string) => {
    const id = grantID(grant);
    const current = selectedForGrant(grant, selectedRewards);
    const { maximum } = rewardLimits(grant, rewardList(grant).length);
    if (!current.includes(choiceID) && current.length >= maximum) {
      setFeedback({ tone: 'error', message: `This reward allows up to ${maximum} selection${maximum === 1 ? '' : 's'}.` });
      return;
    }
    setSelectedRewards((previous) => ({
      ...previous,
      [id]: current.includes(choiceID) ? current.filter((value) => value !== choiceID) : [...current, choiceID],
    }));
    setFeedback(null);
  };

  const reviewReward = async (grant: DynamicRecord) => {
    if (busyAction) return;
    const id = grantID(grant);
    const groupID = text(grant.groupId ?? rec(grant.info).rewardGroupId ?? rec(grant.rewardGroup).id);
    const options = rewardList(grant);
    const selections = selectedForGrant(grant, selectedRewards);
    const { minimum, maximum } = rewardLimits(grant, options.length);
    if (!id || !groupID || selections.length < minimum || selections.length > maximum) {
      setFeedback({ tone: 'error', message: `Choose between ${minimum} and ${maximum} rewards before reviewing.` });
      return;
    }
    setBusyAction('review');
    try {
      const preview = await previewExpandedReviewedOperation({ kind: 'reward-select', rewardSelections: [{ grantId: id, rewardGroupId: groupID, selections }] });
      const labels = selections.map((selection) => {
        const index = options.findIndex((option, optionIndex) => rewardID(option, optionIndex) === selection);
        return index >= 0 ? resolveRewardDisplay(options[index], catalog.skins, catalog.champions, index).label : selection;
      });
      setReview({ previewId: preview.id, kind: preview.kind, title: 'Confirm reward selection', description: 'Review the exact choices before sending them to League. This action may not be reversible.', confirmation: preview.confirmation, targetCount: 1, targetLabels: labels });
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'Could not prepare the reward selection.') });
    } finally {
      setBusyAction('');
    }
  };

  const confirmReview = async (previewID: string, confirmation: string) => {
    const status = await runReviewedOperation(previewID, confirmation);
    if (status.state !== 'complete') throw new Error(`Operation ${status.state}`);
    setFeedback({ tone: 'success', message: 'Reward selection applied.' });
    setSelectedRewards({});
    await refresh(true);
  };

  const acknowledge = async () => {
    if (busyAction) return;
    setBusyAction('acknowledge');
    try {
      await acknowledgeProgressMastery();
      setFeedback({ tone: 'success', message: 'Mastery notification acknowledged.' });
      await refresh(true);
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'Could not acknowledge mastery notification.') });
    } finally {
      setBusyAction('');
    }
  };

  const hasAnyProgressData = Boolean(missions || rewards || mastery);

  if (!connected && !hasAnyProgressData) {
    return (
      <div className="progress-page">
        <PageHeader
          variant="workspace"
          icon={BookOpen}
          eyebrow="PLAYER PROGRESS"
          title="Progress"
          description="Track active missions, champion mastery progression, and pending reward choices."
          meta={<StatusBadge tone="neutral">League offline</StatusBadge>}
        />
        <OfflineStandby
          icon={BookOpen}
          title="Progress is waiting for League"
          description="Connect the League Client to track active missions, champion mastery scores, and claimable rewards."
          primaryAction={
            <button type="button" className="btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('riftops:navigate', { detail: 'play' }))}>
              Open Play &amp; Queue
            </button>
          }
          highlights={[
            { icon: Award, title: 'Missions & Event Tracks', detail: 'Group Daily, Event, Mastery, and Claim-Ready quests cleanly.' },
            { icon: Trophy, title: 'Champion Mastery', detail: 'Inspect total mastery levels, highest grades, and point leaders.' },
            { icon: Gem, title: 'Pending Reward Grants', detail: 'Review earned orbs, icons, and event pass drops before claiming.' },
          ]}
        />
      </div>
    );
  }

  return (
    <div className="progress-page" aria-busy={loading || Boolean(busyAction)}>
      <PageHeader
        variant="workspace"
        icon={BookOpen}
        eyebrow="PLAYER PROGRESS"
        title="Progress"
        description="Track active missions, champion mastery progression, and pending reward choices."
        meta={
          <StatusBadge tone={connected ? 'live' : 'neutral'} pulse={connected}>
            {!connected ? 'Cached snapshot' : loading ? 'Syncing with League' : error ? 'Some data unavailable' : 'Synced'}
          </StatusBadge>
        }
        actions={
          <button type="button" className="page-header__button" onClick={() => void refresh(true)} disabled={loading} aria-busy={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            Refresh
          </button>
        }
      />

      {!connected && (
        <RefreshIndicator
          refreshing={false}
          error="Showing cached missions and mastery while League Client is offline."
          onRetry={() => void refresh(true)}
        />
      )}

      {error && (
        <StateBanner
          kind="error"
          message={error}
          actionLabel="Retry"
          actionDisabled={loading}
          onAction={() => void refresh(true)}
        />
      )}
      {feedback && (
        <div className={`feedback-banner feedback-banner--${feedback.tone}`} role={feedback.tone === 'error' ? 'alert' : 'status'}>
          <span>{feedback.message}</span>
        </div>
      )}

      {loading && !hasAnyProgressData ? (
        <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading player progress">
          <SkeletonKpiStrip count={4} />
          <SkeletonRowList count={5} />
        </div>
      ) : (
        <>
          {loading && hasAnyProgressData && <RefreshIndicator refreshing label="Syncing missions, mastery, and rewards…" />}

          <section className="progress-summary" aria-label="Progress summary">
            <SummaryStat label="Active missions" value={String(activeMissions.length)} detail={missions?.missions ? `${missions.missions.length} tracked in League` : 'Mission feed unavailable'} />
            <SummaryStat label="Pending rewards" value={String(pendingRewards.length)} detail={pendingRewards.length ? 'Your choice is needed' : 'Nothing waiting'} accent={pendingRewards.length > 0} />
            <SummaryStat label="Mastery score" value={score ? score.toLocaleString() : '—'} detail={mastery ? `${filteredMastery.length} champions tracked` : 'Mastery feed unavailable'} />
            <SummaryStat label="League loadouts" value={remoteClient ? '—' : String(loadoutCount)} detail={remoteClient ? 'Desktop only' : 'Saved in your client'} />
          </section>

          <div className="workflow-tabs" role="tablist" aria-label="Progress sections">
            <button type="button" role="tab" aria-selected={progressView === 'missions'} onClick={() => setProgressView('missions')}><BookOpen aria-hidden="true" />Missions</button>
            <button type="button" role="tab" aria-selected={progressView === 'mastery'} onClick={() => setProgressView('mastery')}><Sparkles aria-hidden="true" />Mastery</button>
            <button type="button" role="tab" aria-selected={progressView === 'rewards'} onClick={() => setProgressView('rewards')}><Gem aria-hidden="true" />Rewards{pendingRewards.length > 0 && <b>{pendingRewards.length} waiting</b>}</button>
          </div>
          <div className="progress-workspace-panel">
            <section className="progress-surface" role="tabpanel" hidden={progressView !== 'missions'}>
              <header className="progress-surface__header flex items-center justify-between gap-2">
                <div className="progress-section-title">
                  <BookOpen aria-hidden="true" />
                  <div>
                    <h2>Missions</h2>
                    <p>Track objectives before they expire.</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1 bg-black/40 p-0.5 rounded-lg border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setMissionFilter('active')} aria-pressed={missionFilter === 'active'}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition cursor-pointer ${
                        missionFilter === 'active' ? 'bg-white/10 text-white shadow-sm' : 'text-text-dim hover:text-white'
                      }`}
                    >
                      Active
                    </button>
                    <button
                      type="button"
                      onClick={() => setMissionFilter('all')} aria-pressed={missionFilter === 'all'}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition cursor-pointer ${
                        missionFilter === 'all' ? 'bg-white/10 text-white shadow-sm' : 'text-text-dim hover:text-white'
                      }`}
                    >
                      All
                    </button>
                  </div>
                  <span className="progress-section-count">{displayMissions.length} {missionFilter}</span>
                </div>
              </header>
              {sectionErrors.missions && (
                <div className="px-4 pt-3">
                  <StateBanner kind="partial-error" compact message={sectionErrors.missions} actionLabel="Retry" onAction={() => void refresh(true)} />
                </div>
              )}
              {scopedMissions.length > 0 && (
                <div className="px-4 pt-3 flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Mission category filter">
                  {([
                    { id: 'all', label: 'All' },
                    { id: 'claimable', label: 'Ready to Claim' },
                    { id: 'daily', label: 'Daily' },
                    { id: 'event', label: 'Event' },
                    { id: 'mastery', label: 'Mastery' },
                    { id: 'classic', label: 'Classic' },
                  ] as Array<{ id: MissionCategoryKey; label: string }>).map((cat) => {
                    const count = categoryCounts[cat.id];
                    const selected = missionCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setMissionCategory(cat.id)}
                        aria-pressed={selected}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                          selected
                            ? 'bg-cyan-500/20 border-cyan-400/40 text-white'
                            : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-slate-100 hover:bg-white/[0.06]'
                        }`}
                      >
                        <span>{cat.label}</span>
                        <b className="px-1.5 py-0.2 rounded bg-white/[0.08] text-[11px] tabular-nums">{count}</b>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="progress-surface__body progress-missions-grid">
                {displayMissions.length ? displayMissions.slice(0, 18).map((mission) => <MissionRow key={text(mission.id)} mission={mission} />) : (
                  <StatePanel
                    compact
                    kind={missionFilter === 'active' && (missions?.missions?.length || 0) > 0 ? 'no-results' : sectionErrors.missions ? 'error' : 'empty'}
                    icon={CalendarClock}
                    title={missionFilter === 'active' && (missions?.missions?.length || 0) > 0 ? 'No active missions right now' : missions ? 'No missions found' : 'Mission data unavailable'}
                    description={
                      missionFilter === 'active' && (missions?.missions?.length || 0) > 0
                        ? `All ${missions?.missions?.length} tracked missions are completed or inactive.`
                        : missions
                          ? 'League has no matching objectives for this account right now.'
                          : 'Refresh after the League Client is ready.'
                    }
                    action={
                      missionFilter === 'active' && (missions?.missions?.length || 0) > 0 ? (
                        <button type="button" className="btn-secondary text-xs" onClick={() => setMissionFilter('all')}>Show all missions</button>
                      ) : (
                        <button type="button" className="btn-secondary text-xs" onClick={() => void refresh(true)}><RefreshCw />Retry</button>
                      )
                    }
                  />
                )}
              </div>
            </section>

            <section className="progress-surface" role="tabpanel" hidden={progressView !== 'mastery'}>
              <header className="progress-surface__header flex flex-wrap items-center justify-between gap-2">
                <div className="progress-section-title">
                  <Award aria-hidden="true" />
                  <div>
                    <h2>Mastery</h2>
                    <p>Champion levels and recent progress.</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="relative flex items-center">
                    <Search className="w-3.5 h-3.5 text-text-dim absolute left-2.5 pointer-events-none" />
                    <input
                      type="text"
                      value={masterySearch}
                      onChange={(e) => setMasterySearch(e.target.value)}
                      placeholder="Find champion..." aria-label="Search champion mastery"
                      className="pl-8 pr-7 py-1 rounded-lg text-xs bg-black/40 border border-white/[0.08] text-white placeholder:text-text-dim focus:outline-none focus:border-primary/50 w-32 sm:w-36"
                    />
                    {masterySearch && (
                      <button
                        type="button"
                        onClick={() => setMasterySearch('')}
                        className="absolute right-2 text-text-dim hover:text-white"
                        title="Clear search" aria-label="Clear mastery search"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <GlassSelect
                    value={masterySort}
                    onChange={(val) => setMasterySort(val as typeof masterySort)}
                    ariaLabel="Sort champions"
                    searchable={false}
                    minMenuWidth={205}
                    className="w-[162px]"
                    options={[
                      { value: 'points', label: 'Highest Points', icon: <Award className="w-3.5 h-3.5 text-cyan-300" /> },
                      { value: 'level', label: 'Highest Level', icon: <Trophy className="w-3.5 h-3.5 text-cyan-200" /> },
                      { value: 'closest', label: 'Closest to Next Level', icon: <Sparkles className="w-3.5 h-3.5 text-cyan-300" /> },
                      { value: 'recent', label: 'Recently Played', icon: <Clock3 className="w-3.5 h-3.5 text-[#9ba6b8]" /> },
                    ]}
                  />
                  <span className="progress-section-count">
                    {score ? `${score.toLocaleString()} score` : 'No score'}
                  </span>
                </div>
              </header>
              {sectionErrors.mastery && (
                <div className="px-4 pt-3">
                  <StateBanner kind="partial-error" compact message={sectionErrors.mastery} actionLabel="Retry" onAction={() => void refresh(true)} />
                </div>
              )}
              {Boolean(mastery?.notification) && (
                <div className="progress-notification">
                  <div><Sparkles aria-hidden="true" /><span>New mastery progress is ready to review.</span></div>
                  {!remoteClient && (
                    <button type="button" className="btn-secondary" disabled={busyAction !== ''} onClick={() => void acknowledge()}>
                      {busyAction === 'acknowledge' ? 'Saving…' : 'Acknowledge'}
                    </button>
                  )}
                </div>
              )}
              <div className="progress-surface__body progress-mastery-grid">
                {displayedMastery.length ? displayedMastery.map((champion) => <MasteryCard key={text(champion.championId)} champion={champion} catalog={catalog.champions} />) : (
                  <StatePanel
                    compact
                    kind={masterySearch ? 'no-results' : sectionErrors.mastery ? 'error' : 'empty'}
                    icon={Trophy}
                    title={masterySearch ? 'No matching champions' : 'Mastery data unavailable'}
                    description={masterySearch ? 'Try a different champion name or clear the search.' : 'Champion levels will appear when League returns mastery data.'}
                    action={masterySearch ? <button type="button" className="btn-secondary text-xs" onClick={() => setMasterySearch('')}>Reset search</button> : undefined}
                  />
                )}
              </div>
              {filteredMastery.length > displayedMastery.length && (
                <div className="p-3 text-center border-t border-white/[0.06]">
                  <button
                    type="button"
                    className="btn-secondary text-xs"
                    onClick={() => setMasteryLimit((prev) => prev + 12)}
                  >
                    Show more champions ({displayedMastery.length} of {filteredMastery.length})
                  </button>
                </div>
              )}
              {!Object.keys(catalog.champions).length && displayedMastery.length > 0 && <div className="progress-data-note"><Info aria-hidden="true" /> Champion names are unavailable from League metadata; IDs will resolve on the next refresh.</div>}
            </section>
          </div>

          <section className="progress-surface progress-rewards" role="tabpanel" hidden={progressView !== 'rewards'}>
            <header className="progress-surface__header"><div className="progress-section-title"><Gem aria-hidden="true" /><div><h2>Rewards</h2><p>Review each choice before sending it to League.</p></div></div><span className="progress-section-count">{pendingRewards.length} pending</span></header>
            {sectionErrors.rewards && (
              <div className="px-4 pt-3">
                <StateBanner kind="partial-error" compact message={sectionErrors.rewards} actionLabel="Retry" onAction={() => void refresh(true)} />
              </div>
            )}
            <div className="progress-surface__body">
              {pendingRewards.length ? <>
                <div className="progress-rewards__guide"><div><Sparkles aria-hidden="true" /><span><strong>Choose your reward</strong><small>Selections are reviewed first and never sent automatically.</small></span></div><b>{pendingRewards.length} choice{pendingRewards.length === 1 ? '' : 's'} waiting</b></div>
                <div className="progress-rewards__list">{pendingRewards.map((grant, grantIndex) => {
                  const id = grantID(grant) || `grant-${grantIndex + 1}`;
                  const options = rewardList(grant);
                  const selected = selectedForGrant(grant, selectedRewards);
                  const { minimum, maximum } = rewardLimits(grant, options.length);
                  return <article key={id} className="progress-reward-grant">
                    <header className="progress-reward-grant__header"><div><strong>Reward selection</strong><span>{grant.createdAt ? `Received ${formatDate(grant.createdAt)}` : 'Pending in League'}</span></div><span className="progress-reward-status">Pending choice</span></header>
                    <div className="progress-reward-grant__meta"><span><b>{minimum === maximum ? `Choose ${minimum}` : `Choose ${minimum}–${maximum}`}</b> option{maximum === 1 ? '' : 's'}</span><span>{text(grant.strategy, 'SELECTION')} strategy</span><span>{selected.length} selected</span></div>
                    {options.length ? <>
                      <div className="progress-reward-options">{options.slice(0, 12).map((reward, index) => {
                        const choiceID = rewardID(reward, index);
                        return <RewardChoice key={choiceID} reward={reward} index={index} active={selected.includes(choiceID)} disabled={remoteClient} catalog={catalog} onClick={() => toggleReward(grant, choiceID)} />;
                      })}</div>
                      {options.length > 12 && <p className="text-[11px] text-text-dim mt-2">Showing first 12 of {options.length} available options.</p>}
                    </> : <div className="progress-empty progress-empty--compact"><Info aria-hidden="true" /><span>League returned this grant without selectable reward details.</span></div>}
                    <footer className="progress-reward-grant__footer">{remoteClient ? <span className="progress-reward-remote"><Info aria-hidden="true" /> Reward choices can only be applied on the desktop app.</span> : <span>{selected.length < minimum ? `${minimum - selected.length} more required` : selected.length === maximum ? 'Ready to review' : `${maximum - selected.length} more allowed`}</span>}<button type="button" className="btn-primary" onClick={() => void reviewReward(grant)} disabled={remoteClient || busyAction !== '' || selected.length < minimum || selected.length > maximum}>{busyAction === 'review' ? 'Preparing…' : 'Review selection'} <ChevronRight aria-hidden="true" /></button></footer>
                  </article>;
                })}</div>
              </> : <div className="progress-empty progress-empty--inline"><Gem aria-hidden="true" /><strong>No pending rewards</strong><p>New reward choices will appear here when League grants them.</p></div>}
            </div>
          </section>
        </>
      )}
      <ReviewOperationModal operation={review} onClose={() => setReview(null)} onConfirm={confirmReview} />
    </div>
  );
}
