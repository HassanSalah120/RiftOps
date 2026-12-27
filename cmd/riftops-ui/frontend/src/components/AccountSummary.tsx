import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePolling } from '../hooks/usePolling';
import {
  ChevronDown,
  Layers,
  Loader2,
  RefreshCw,
  Zap,
} from 'lucide-react';
import {
  fetchConnectedLeagueAccount,
  fetchDDragonVersion,
  fetchLaunchProfiles,
  fetchLCUProfile,
  fetchProfileSessionStatuses,
  switchLaunchProfile,
  type ConnectedLeagueAccount,
  type LaunchProfile,
  type LCUProfile,
  type ProfileSessionStatus,
} from '../api';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { accountRankLabel, normalizeRegionLabel } from '../lib/accountRank';
import ConfirmModal from './ConfirmModal';
import { ProfileAvatar } from './DesignPrimitives';
import type { ConfirmAction } from '../types';
import { errorMessage } from '../lib/errors';

interface AccountSummaryProps {
  activeProfileId?: string;
  onRefreshSnapshot?: () => Promise<void>;
  onOpenAccountsHub?: () => void;
  showToast?: (title: string, message: string, type?: 'info' | 'success' | 'error') => void;
}

function rankedEntry(profile: LCUProfile | null) {
  return (
    profile?.league?.find((item) => item.queueType === 'RANKED_SOLO_5x5') ||
    profile?.league?.find((item) => item.queueType === 'RANKED_FLEX_SR') ||
    profile?.league?.[0]
  );
}

function rankLabel(profile: LCUProfile | null): string {
  const entry = rankedEntry(profile);
  if (!entry?.tier) return 'Unranked';
  const tier = entry.tier.charAt(0) + entry.tier.slice(1).toLowerCase();
  return `${tier} ${entry.rank || entry.division || ''}`.trim();
}

export default function AccountSummary({
  activeProfileId,
  onRefreshSnapshot,
  onOpenAccountsHub,
  showToast,
}: AccountSummaryProps) {
  const { connected, pageVisible, performanceMode, streamerMode } = useLCUConnection();
  const [profile, setProfile] = useState<LCUProfile | null>(null);
  const [version, setVersion] = useState('');
  const [loading, setLoading] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [profiles, setProfiles] = useState<LaunchProfile[]>([]);
  const [statuses, setStatuses] = useState<Record<string, ProfileSessionStatus>>({});
  const [connectedAccount, setConnectedAccount] = useState<ConnectedLeagueAccount | null>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmAction | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const switchLock = useRef(false);

  // Close dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDropdownOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dropdownOpen]);

  const loadData = useCallback(async () => {
    if (!pageVisible) return;
    setLoading(true);
    try {
      const [nextProfiles, nextStatuses, nextConnected, ddragon] = await Promise.all([
        fetchLaunchProfiles().catch(() => []),
        fetchProfileSessionStatuses().catch(() => ({})),
        fetchConnectedLeagueAccount().catch(() => null),
        version ? Promise.resolve({ version }) : fetchDDragonVersion().catch(() => ({ version: '' })),
      ]);

      setProfiles(nextProfiles);
      setStatuses(nextStatuses);
      setConnectedAccount(nextConnected);
      if (ddragon?.version) setVersion(ddragon.version);

      if (connected) {
        try {
          const lcu = await fetchLCUProfile();
          setProfile(lcu);
        } catch {
          setProfile(null);
        }
      } else {
        setProfile(null);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [connected, pageVisible, version]);

  const pollInterval = performanceMode === 'fast' ? 15_000 : performanceMode === 'quiet' ? 60_000 : 30_000;
  useEffect(() => {
    void loadData();
  }, [loadData]);
  usePolling(loadData, pollInterval, pageVisible);

  // Find active profile record
  const activeProfile = useMemo(() => {
    if (activeProfileId) {
      const match = profiles.find((p) => p.id === activeProfileId);
      if (match) return match;
    }
    return profiles[0] || null;
  }, [activeProfileId, profiles]);

  // Ranked info
  const rank = rankedEntry(profile);
  const activeSoloTier = useMemo(() => {
    if (rank?.tier) return rank.tier.toLowerCase();
    if (activeProfile?.rank?.solo?.tier) return activeProfile.rank.solo.tier.toLowerCase();
    return 'unranked';
  }, [rank, activeProfile]);

  const activeRegion = useMemo(() => {
    return normalizeRegionLabel(connectedAccount?.region || activeProfile?.region);
  }, [connectedAccount, activeProfile]);

  const summoner = profile?.summoner;
  const riotID = useMemo(() => {
    if (summoner) {
      if (streamerMode) return 'Demo Player#EUW';
      const name = summoner.gameName || summoner.displayName || 'League account';
      return summoner.tagLine ? `${name}#${summoner.tagLine}` : name;
    }
    if (activeProfile?.riotId) {
      return streamerMode ? 'Hidden Account#EUW' : activeProfile.riotId;
    }
    if (activeProfile?.name) {
      return activeProfile.name;
    }
    return 'League Account';
  }, [summoner, streamerMode, activeProfile]);

  const level = useMemo(() => {
    if (summoner?.summonerLevel) return `Level ${summoner.summonerLevel}`;
    return 'Ready to launch';
  }, [summoner]);

  // Switch execution
  const executeSwitch = async (profileId: string) => {
    if (switchLock.current) return;
    switchLock.current = true;
    setSwitchingId(profileId);
    try {
      const res = await switchLaunchProfile(profileId);
      await loadData();
      if (onRefreshSnapshot) await onRefreshSnapshot().catch(() => undefined);
      setDropdownOpen(false);
      showToast?.(
        'Account Switched',
        `Active session restored for ${res.profile.name}. Ready to launch.`,
        'success'
      );
    } catch (err) {
      showToast?.('Switch Failed', errorMessage(err, 'Could not restore account session'), 'error');
    } finally {
      switchLock.current = false;
      setSwitchingId(null);
    }
  };

  const handleRequestSwitch = (target: LaunchProfile) => {
    if (target.id === activeProfile?.id) {
      setDropdownOpen(false);
      return;
    }

    // UX Rule: Safe session interruption guard
    if (connected) {
      setConfirmation({
        open: true,
        danger: true,
        title: 'Switch League Account?',
        message: `League of Legends is currently running.\n\nSwitching accounts will close your active Riot Client session to restore "${target.name}".\n\nDo you want to close the active session and switch?`,
        actionLabel: 'Close & Switch',
        onConfirm: () => {
          setConfirmation(null);
          void executeSwitch(target.id);
        },
      });
      return;
    }

    void executeSwitch(target.id);
  };

  // Other accounts for quick switcher (limit to 4)
  const otherAccounts = useMemo(() => {
    return profiles.filter((p) => p.id !== activeProfile?.id).slice(0, 4);
  }, [profiles, activeProfile]);

  return (
    <>
      {confirmation && <ConfirmModal action={confirmation} onClose={() => setConfirmation(null)} />}

      <section
        ref={dropdownRef}
        className="summoner-card-home ro-glass-panel relative p-4 transition-all duration-200"
        aria-label="Current League Summoner & Quick Switcher"
      >
        {/* Top Eyebrow / Status Row */}
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.08] text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-cyan-300 tracking-widest uppercase text-[10px]">CURRENT SUMMONER</span>
            <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.1] text-[10px] font-bold text-slate-300 uppercase tracking-wider">
              {activeRegion}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                connected ? 'bg-emerald-400' : 'bg-slate-500'
              }`}
              title={connected ? 'League Client connected' : 'Local account save'}
            />
            <span className="text-[11px] font-medium text-slate-400">
              {connected ? 'Connected' : 'Selected'}
            </span>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-50 hover:bg-white/[0.05] transition cursor-pointer"
              aria-label="Refresh summoner info"
              title="Refresh summoner info"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Summoner & Rank Content */}
        <div className="flex items-center justify-between gap-4 py-3.5">
          {/* Avatar & Identity */}
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="relative w-12 h-12 rounded-xl bg-[#0b0d18] border border-white/15 p-0.5 shrink-0 overflow-hidden">
              <ProfileAvatar
                iconId={summoner?.profileIconId ?? connectedAccount?.profileIconId ?? activeProfile?.rank?.profileIconId}
                version={version}
                size={48}
                className="w-full h-full object-cover rounded-[10px]"
                loading="eager"
              />
            </div>

            <div className="min-w-0 flex flex-col">
              <strong className="text-sm font-bold text-slate-50 truncate tracking-tight">
                {riotID}
              </strong>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-xs text-slate-400 truncate">{level}</span>
                <span className="w-1 h-1 rounded-full bg-white/20" />
                <span className="text-[10px] font-semibold text-cyan-300 uppercase tracking-wider">
                  Selected account
                </span>
              </div>
            </div>
          </div>

          {/* Rank Wing & LP */}
          <div className="flex items-center gap-2.5 shrink-0 pl-3 border-l border-white/[0.08]">
            <div className="w-10 h-10 flex items-center justify-center shrink-0">
              <img
                src={`/league/ranks/${activeSoloTier}.png`}
                alt=""
                className="max-h-full max-w-full object-contain drop-shadow-[0_2px_8px_rgba(0,0,0,0.7)]"
                onError={(e) => {
                  e.currentTarget.src = '/league/ranks/unranked.png';
                }}
              />
            </div>
            <div className="flex flex-col text-right">
              <span className="text-[10px] font-bold text-slate-400 tracking-wider uppercase">SOLO / FLEX</span>
              <strong className="text-xs font-bold text-slate-100 whitespace-nowrap">
                {profile ? rankLabel(profile) : activeProfile?.rank?.solo ? accountRankLabel(activeProfile.rank.solo) : 'Unranked'}
              </strong>
            </div>
          </div>
        </div>

        {/* Quick Actions Bar */}
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={() => setDropdownOpen((prev) => !prev)}
            className="ro-btn-secondary px-3 py-1.5 text-xs font-semibold text-slate-100 cursor-pointer"
            aria-expanded={dropdownOpen}
            aria-haspopup="true"
          >
            <Zap className="w-3.5 h-3.5 text-cyan-300" />
            <span>Switch account</span>
            <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${dropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          {onOpenAccountsHub && (
            <button
              type="button"
              onClick={onOpenAccountsHub}
              className="flex items-center gap-1 text-xs font-semibold text-cyan-300 hover:text-cyan-200 px-2 py-1 rounded-lg hover:bg-white/[0.05] transition cursor-pointer"
            >
              <span>Manage accounts</span>
              <span className="text-sm leading-none">&rarr;</span>
            </button>
          )}
        </div>

        {/* ═══════════════════════════════════════════════
           QUICK SWITCH DROPDOWN POPOVER
           ═══════════════════════════════════════════════ */}
        {dropdownOpen && (
          <div className="ro-glass-overlay absolute top-[calc(100%+8px)] left-0 right-0 z-50 rounded-2xl p-3 animate-fadeIn">
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/[0.08]">
              <span className="text-[10px] font-black text-cyan-300 tracking-widest uppercase">
                QUICK ACCOUNT SWITCH
              </span>
              <span className="text-[10px] text-slate-400">
                {profiles.length} total account{profiles.length === 1 ? '' : 's'}
              </span>
            </div>

            {otherAccounts.length === 0 ? (
              <div className="py-4 text-center">
                <p className="text-xs text-slate-400">No other saved accounts found.</p>
                {onOpenAccountsHub && (
                  <button
                    type="button"
                    onClick={() => {
                      setDropdownOpen(false);
                      onOpenAccountsHub();
                    }}
                    className="mt-2 text-xs font-bold text-cyan-300 hover:underline cursor-pointer"
                  >
                    + Add an account in Accounts Hub
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-white/[0.06] max-h-60 overflow-y-auto pr-1">
                {otherAccounts.map((p) => {
                  const tier = (p.rank?.solo?.tier || 'unranked').toLowerCase();
                  const isSwitching = switchingId === p.id;
                  const status = statuses[p.id];
                  const rankText = p.rank?.solo ? accountRankLabel(p.rank.solo) : 'Unranked';

                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 py-2 px-1.5 rounded-lg hover:bg-white/[0.04] transition group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg overflow-hidden flex items-center justify-center shrink-0">
                          {p.rank?.profileIconId !== undefined && p.rank.profileIconId >= 0 ? (
                            <ProfileAvatar
                              iconId={p.rank.profileIconId}
                              version={version}
                              size={32}
                              className="w-full h-full object-cover rounded-lg"
                              fallback={
                                <img
                                  src={`/league/ranks/${tier}.png`}
                                  alt=""
                                  className="max-h-full max-w-full object-contain"
                                  onError={(e) => {
                                    e.currentTarget.src = '/league/ranks/unranked.png';
                                  }}
                                />
                              }
                            />
                          ) : (
                            <img
                              src={`/league/ranks/${tier}.png`}
                              alt=""
                              className="max-h-full max-w-full object-contain"
                              onError={(e) => {
                                e.currentTarget.src = '/league/ranks/unranked.png';
                              }}
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex flex-col">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-50 truncate">
                              {streamerMode ? 'Saved Account' : p.name}
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-white/[0.06] text-[9px] font-bold text-slate-400">
                              {normalizeRegionLabel(p.region)}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-medium truncate">
                            {rankText}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRequestSwitch(p)}
                        disabled={switchingId !== null}
                        className="ro-btn-primary px-3 py-1.5 text-xs cursor-pointer shrink-0 disabled:opacity-50"
                        title={status?.saved ? 'Restore saved session' : 'Sign into Riot Client'}
                      >
                        {isSwitching ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Zap className="w-3.5 h-3.5" />
                        )}
                        <span>{isSwitching ? 'Switching…' : 'Switch'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Dropdown Footer */}
            {onOpenAccountsHub && (
              <div className="pt-2.5 mt-2 border-t border-white/[0.08] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setDropdownOpen(false);
                    onOpenAccountsHub();
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-cyan-300 transition cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>All Accounts & Management Hub &rarr;</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
