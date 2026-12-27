import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ChevronDown,
  Download,
  Globe,
  Info,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Trophy,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { EmptyState } from '../components/DesignPrimitives';
import GlassSelect from '../components/GlassSelect';
import { RefreshIndicator, SkeletonCard, StatePanel } from '../components/StatePrimitives';
import AccountCard from '../components/accounts/AccountCard';
import AccountDetailsDrawer from '../components/accounts/AccountDetailsDrawer';
import {
  captureSavedLogin,
  deleteLaunchProfile,
  exportLaunchProfiles,
  fetchConnectedLeagueAccount,
  fetchLaunchProfiles,
  fetchProfileSessionStatuses,
  importLaunchProfiles,
  peekCachedJSON,
  saveLaunchProfile,
  switchLaunchProfile,
  type ConnectedLeagueAccount,
  type LaunchProfile,
  type ProfileSessionStatus,
} from '../api';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { normalizeRegionLabel } from '../lib/accountRank';
import {
  TIER_ORDER,
  filterAndSortProfiles,
  getRankData,
  normalizeTier,
  type AccountSortMode,
  type TierName,
} from '../lib/accountsFilter';
import ConfirmModal from '../components/ConfirmModal';
import type { ConfirmAction } from '../types';
import '../styles/accountsHub.css';
import AccountProfileModal from '../components/AccountProfileModal';
import { errorCode, errorMessage, friendlyErrorMessage } from '../lib/errors';

interface AccountsHubPageProps {
  activeProfileId?: string;
  showToast?: (title: string, message: string, type?: 'info' | 'success' | 'error') => void;
  onRefreshSnapshot?: () => Promise<void>;
  streamerMode?: boolean;
}

const REGIONS = [
  { value: 'all', label: 'All regions' },
  { value: 'EUW1', label: 'Europe West (EUW)' },
  { value: 'EUN1', label: 'Europe Nordic & East (EUNE)' },
  { value: 'NA1', label: 'North America (NA)' },
  { value: 'KR', label: 'Korea (KR)' },
  { value: 'TR1', label: 'Türkiye (TR)' },
  { value: 'RU', label: 'Russia (RU)' },
  { value: 'BR1', label: 'Brazil (BR)' },
  { value: 'LA1', label: 'Latin America North (LAN)' },
  { value: 'LA2', label: 'Latin America South (LAS)' },
  { value: 'OC1', label: 'Oceania (OCE)' },
  { value: 'JP1', label: 'Japan (JP)' },
  { value: 'SG2', label: 'Singapore (SG)' },
  { value: 'PH2', label: 'Philippines (PH)' },
  { value: 'TW2', label: 'Taiwan (TW)' },
  { value: 'VN2', label: 'Vietnam (VN)' },
  { value: 'TH2', label: 'Thailand (TH)' },
  { value: 'ME1', label: 'Middle East (ME)' },
];

const TIER_ACCENT: Record<TierName, string> = {
  Challenger: '#38bdf8',
  Grandmaster: '#f43f5e',
  Master: '#c084fc',
  Diamond: '#60a5fa',
  Emerald: '#34d399',
  Platinum: '#2dd4bf',
  Gold: '#fbbf24',
  Silver: '#94a3b8',
  Bronze: '#d97706',
  Iron: '#78716c',
  Unranked: '#64748b',
};

const LORE_NAMES = [
  'Piltover Scout#EUNE',
  'Targon Stargazer#EUW',
  'Bandle Gunner#EUW',
  'Zaunite Chemist#EUW',
  'Noxian Vanguard#EUW',
  'Ionian Mystic#ME',
];

export default function AccountsHubPage({
  activeProfileId,
  showToast,
  onRefreshSnapshot,
  streamerMode = false,
}: AccountsHubPageProps) {
  const { connected: leagueConnected } = useLCUConnection();
  const [profiles, setProfiles] = useState<LaunchProfile[]>(() => peekCachedJSON<LaunchProfile[]>('/api/profiles')?.value ?? []);
  const [statuses, setStatuses] = useState<Record<string, ProfileSessionStatus>>(() => peekCachedJSON<Record<string, ProfileSessionStatus>>('/api/profiles/sessions')?.value ?? {});
  const [loading, setLoading] = useState(() => !peekCachedJSON('/api/profiles'));
  const [loadError, setLoadError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [savingSession, setSavingSession] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, []);

  const [selectedTierFilter, setSelectedTierFilter] = useState<string | null>(null);
  const [selectedRegion, setSelectedRegion] = useState('all');
  const [showFilters, setShowFilters] = useState(false);
  const [starredOnly, setStarredOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<AccountSortMode>('rank-desc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [queueMode, setQueueMode] = useState<'solo' | 'flex'>('solo');
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [confirmation, setConfirmation] = useState<ConfirmAction | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<LaunchProfile | null>(null);
  const [connectedAccount, setConnectedAccount] = useState<ConnectedLeagueAccount | null>(null);
  const [modalForm, setModalForm] = useState({
    name: '',
    riotId: '',
    region: 'EUW1',
    accountLabel: '',
    loginUsername: '',
  });

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [profData, statusData, connData] = await Promise.all([
        fetchLaunchProfiles(),
        fetchProfileSessionStatuses().catch(() => ({})),
        fetchConnectedLeagueAccount().catch(() => null),
      ]);
      setProfiles(profData);
      setStatuses(statusData);
      setConnectedAccount(connData?.available ? connData : null);
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Failed to load accounts').message;
      setLoadError(msg);
      showToast?.('Error', msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest('.account-card__menu-wrap')) setOpenMenuId(null);
      if (!el.closest('.accounts-more-wrap')) setMoreActionsOpen(false);
    };
    window.addEventListener('click', handler);
    return () => window.removeEventListener('click', handler);
  }, []);

  const distribution = useMemo(() => {
    const counts: Record<TierName, number> = {
      Challenger: 0,
      Grandmaster: 0,
      Master: 0,
      Diamond: 0,
      Emerald: 0,
      Platinum: 0,
      Gold: 0,
      Silver: 0,
      Bronze: 0,
      Iron: 0,
      Unranked: 0,
    };
    for (const p of profiles) {
      const tier = normalizeTier(getRankData(p, queueMode).tier);
      counts[tier] = (counts[tier] || 0) + 1;
    }
    return counts;
  }, [profiles, queueMode]);

  const starredCount = useMemo(() => profiles.filter((p) => p.starred).length, [profiles]);

  const displayedProfiles = useMemo(
    () =>
      filterAndSortProfiles({
        profiles,
        queueMode,
        tierFilter: selectedTierFilter,
        regionFilter: selectedRegion,
        starredOnly,
        searchQuery,
        sortBy,
      }),
    [profiles, queueMode, selectedTierFilter, selectedRegion, starredOnly, searchQuery, sortBy],
  );

  // Keep inspector selection valid across filter/reload transitions.
  const effectiveSelectedId = useMemo(() => {
    if (selectedProfileId && profiles.some((p) => p.id === selectedProfileId)) return selectedProfileId;
    if (activeProfileId && profiles.some((p) => p.id === activeProfileId)) return activeProfileId;
    return displayedProfiles[0]?.id || profiles[0]?.id || '';
  }, [selectedProfileId, activeProfileId, profiles, displayedProfiles]);

  const selectedProfile = useMemo(
    () => profiles.find((p) => p.id === effectiveSelectedId) || null,
    [profiles, effectiveSelectedId],
  );

  const resolveDisplayName = (profile: LaunchProfile, index: number) =>
    streamerMode ? LORE_NAMES[index % LORE_NAMES.length] : profile.riotId || profile.name;

  const isConnectedProfile = (profile: LaunchProfile) =>
    Boolean(
      connectedAccount?.available &&
        connectedAccount?.riotId &&
        profile.riotId &&
        connectedAccount.riotId.toLowerCase().trim() === profile.riotId.toLowerCase().trim(),
    );

  const executeSwitch = async (profile: LaunchProfile) => {
    if (switchingId) return;
    setSwitchingId(profile.id);
    try {
      const res = await switchLaunchProfile(profile.id);
      await loadProfiles();
      await onRefreshSnapshot?.();
      if (res.targetSessionAvailable) {
        showToast?.(
          'Switched Account',
          `Logged into ${streamerMode ? 'Profile' : profile.name} via session vault.`,
          'success',
        );
      } else {
        showToast?.(
          'Sign-in Required',
          `${streamerMode ? 'Profile' : profile.name} requires manual login. Check 'Stay signed in' in Riot Client.`,
          'info',
        );
      }
    } catch (err) {
      showToast?.('Switch Failed', errorMessage(err, 'Could not switch accounts'), 'error');
    } finally {
      setSwitchingId(null);
    }
  };

  const handleRequestSwitch = (profile: LaunchProfile) => {
    if (profile.id === activeProfileId) return;
    if (leagueConnected) {
      const targetName = streamerMode ? 'profile' : profile.name;
      setConfirmation({
        open: true,
        danger: true,
        title: 'Switch League Account?',
        message: `League of Legends is currently open.\n\nSwitching accounts will close your active Riot Client session to restore "${targetName}".\n\nDo you want to close the active session and switch?`,
        actionLabel: 'Close & Switch',
        onConfirm: () => {
          setConfirmation(null);
          void executeSwitch(profile);
        },
      });
      return;
    }
    void executeSwitch(profile);
  };

  const handleSaveCurrentSession = async () => {
    if (savingSession) return;
    setSavingSession(true);
    try {
      await captureSavedLogin(false);
      await loadProfiles();
      await onRefreshSnapshot?.().catch(() => undefined);
      const activeProf = profiles.find((p) => p.id === activeProfileId);
      showToast?.(
        'Riot Login Saved',
        `Current Riot Client login bound to ${streamerMode ? 'selected profile' : activeProf?.name || 'this account'}.`,
        'success',
      );
    } catch (err) {
      if (errorCode(err) === 'login-not-persisted') {
        setConfirmation({
          open: true,
          title: "'Stay signed in' Required in Riot Client",
          message:
            "Riot Client was signed in without 'Stay signed in' checked below the password field. Riot did not generate a persistent session token on disk.\n\nTo enable 1-click account switching:\n1. Open Riot Client and sign out.\n2. Sign back in with 'Stay signed in' CHECKED.\n3. Return here and click 'Save Current Login'.",
          actionLabel: 'Understood',
          danger: false,
          onConfirm: () => setConfirmation(null),
        });
      } else {
        showToast?.(
          'Could Not Save Riot Login',
          errorMessage(err, 'Keep Riot Client open and signed in, then try again.'),
          'error',
        );
      }
    } finally {
      setSavingSession(false);
    }
  };

  const handleToggleStar = async (profile: LaunchProfile) => {
    const nextStarred = !profile.starred;
    setProfiles((curr) => curr.map((item) => (item.id === profile.id ? { ...item, starred: nextStarred } : item)));
    try {
      await saveLaunchProfile({ ...profile, starred: nextStarred });
    } catch (err) {
      setProfiles((curr) => curr.map((item) => (item.id === profile.id ? { ...item, starred: profile.starred } : item)));
      showToast?.('Update Failed', errorMessage(err, 'Could not update star'), 'error');
    }
  };

  const handleSaveNotes = async (profile: LaunchProfile, notes: string) => {
    try {
      const saved = await saveLaunchProfile({ ...profile, notes: notes.trim() });
      setProfiles((curr) => curr.map((item) => (item.id === saved.id ? saved : item)));
      showToast?.('Notes Saved', `Updated notes for ${streamerMode ? 'profile' : saved.name}.`, 'success');
    } catch (err) {
      showToast?.('Save Failed', errorMessage(err, 'Could not save notes'), 'error');
    }
  };

  const handleCopyRiotId = async (text?: string, id?: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (id) {
        setCopiedId(id);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
      }
      showToast?.('Copied', `Copied ${text} to clipboard`, 'info');
    } catch {
      showToast?.('Clipboard unavailable', `Copy manually: ${text}`, 'info');
    }
  };

  const openAddModal = async () => {
    setEditingProfile(null);
    setModalError('');
    setModalForm({
      name: '',
      riotId: '',
      region: 'EUW1',
      accountLabel: '',
      loginUsername: '',
    });
    try {
      const detected = await fetchConnectedLeagueAccount();
      setConnectedAccount(detected.available ? detected : null);
      if (detected.available && detected.riotId) {
        setModalForm((prev) => ({
          ...prev,
          name: detected.riotId || 'Main Account',
          riotId: detected.riotId || '',
          region: detected.region || prev.region,
        }));
      }
    } catch {
      setConnectedAccount(null);
    }
    setIsModalOpen(true);
  };

  const openEditModal = (profile: LaunchProfile) => {
    setEditingProfile(profile);
    setModalError('');
    setModalForm({
      name: profile.name,
      riotId: profile.riotId || '',
      region: profile.region || 'EUW1',
      accountLabel: profile.accountLabel || '',
      loginUsername: profile.loginUsername || '',
    });
    setIsModalOpen(true);
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalBusy) return;
    const trimmedName = modalForm.name.trim();
    if (!trimmedName) {
      setModalError('Profile nickname is required.');
      return;
    }
    const duplicate = profiles.find(
      (p) => p.id !== editingProfile?.id && p.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (duplicate) {
      setModalError(`An account named "${trimmedName}" already exists.`);
      return;
    }
    setModalBusy(true);
    setModalError('');
    try {
      const saved = await saveLaunchProfile({
        ...(editingProfile || {}),
        id: editingProfile?.id || '',
        name: trimmedName,
        riotId: modalForm.riotId.trim(),
        region: modalForm.region,
        accountLabel: modalForm.accountLabel.trim(),
        loginUsername: modalForm.loginUsername.trim(),
        enabled: editingProfile ? editingProfile.enabled : true,
        status: editingProfile?.status || 'offline',
        defaultGame: editingProfile?.defaultGame || 'lol',
        patchline: editingProfile?.patchline || 'live',
        leagueLocale: editingProfile?.leagueLocale || 'auto',
        connectToMUC: editingProfile ? editingProfile.connectToMUC : true,
      });
      setIsModalOpen(false);
      setSelectedProfileId(saved.id);
      await loadProfiles();
      showToast?.('Saved', `Account ${trimmedName} saved successfully`, 'success');
    } catch (err) {
      const msg = errorMessage(err, 'Could not save profile');
      setModalError(msg);
      showToast?.('Save Failed', msg, 'error');
    } finally {
      setModalBusy(false);
    }
  };

  const handleDelete = (profile: LaunchProfile) => {
    if (profiles.length <= 1) {
      showToast?.('Cannot Delete', 'You must have at least one account profile.', 'error');
      return;
    }
    const name = streamerMode ? 'this account' : profile.name;
    setConfirmation({
      open: true,
      danger: true,
      title: 'Delete Account Profile?',
      message: `Delete ${name} and its saved session credentials?\nThis action cannot be undone.`,
      actionLabel: 'Delete Profile',
      onConfirm: async () => {
        await deleteLaunchProfile(profile.id);
        setConfirmation(null);
        await loadProfiles();
        await onRefreshSnapshot?.();
        showToast?.('Deleted', `Account ${name} removed.`, 'success');
      },
    });
  };

  const handleExport = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const data = await exportLaunchProfiles();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `riftops-accounts-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast?.('Exported', 'Account profiles backup saved.', 'success');
    } catch (err) {
      showToast?.('Export Failed', errorMessage(err, 'Could not export profiles'), 'error');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || backupBusy) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast?.('Import Failed', 'Backup file exceeds 2 MB safety limit.', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setBackupBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error('File does not contain a valid profile array');
      await importLaunchProfiles(parsed);
      await loadProfiles();
      await onRefreshSnapshot?.();
      showToast?.('Imported', `Successfully imported ${parsed.length} profiles.`, 'success');
    } catch (err) {
      showToast?.('Import Failed', errorMessage(err, 'Invalid backup file'), 'error');
    } finally {
      setBackupBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const selectedIndex = profiles.findIndex((p) => p.id === selectedProfile?.id);
  const selectedDisplayName = selectedProfile
    ? resolveDisplayName(selectedProfile, Math.max(0, selectedIndex))
    : '';

  return (
    <>
      {confirmation && <ConfirmModal action={confirmation} onClose={() => setConfirmation(null)} />}

      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        <div className="max-w-[1440px] mx-auto space-y-4">
          <header className="account-heading">
            <h1>Accounts</h1>
            <div className="flex items-center gap-2 shrink-0">
              {profiles.length > 0 && (
                <>
                  <span className="text-xs text-[#9ba6b8] tabular-nums hidden sm:inline">
                    {displayedProfiles.length}/{profiles.length}
                  </span>

                  <div className="flex items-center p-0.5 rounded-[10px] bg-white/[0.045] border border-white/[0.09] h-[34px]" role="group" aria-label="View layout">
                    <button
                      type="button"
                      aria-pressed={viewMode === 'grid'}
                      onClick={() => setViewMode('grid')}
                      title="Grid view"
                      aria-label="Grid view"
                      className={`w-7 h-full rounded-lg grid place-items-center cursor-pointer ${
                        viewMode === 'grid' ? 'bg-cyan-500/18 text-cyan-200' : 'text-[#9ba6b8] hover:text-slate-50'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-pressed={viewMode === 'list'}
                      onClick={() => setViewMode('list')}
                      title="List view"
                      aria-label="List view"
                      className={`w-7 h-full rounded-lg grid place-items-center cursor-pointer ${
                        viewMode === 'list' ? 'bg-cyan-500/18 text-cyan-200' : 'text-[#9ba6b8] hover:text-slate-50'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={handleImportFile}
              />

              <div className="relative accounts-more-wrap">
                <button
                  type="button"
                  disabled={backupBusy}
                  aria-busy={backupBusy}
                  aria-haspopup="menu"
                  aria-expanded={moreActionsOpen}
                  onClick={() => setMoreActionsOpen((open) => !open)}
                  className="ro-btn-ghost h-[34px] px-2.5 text-xs cursor-pointer disabled:opacity-50"
                >
                  <span>{backupBusy ? 'Working…' : 'Backup'}</span>
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                {moreActionsOpen && (
                  <div role="menu" className="absolute right-0 mt-1.5 w-44 rounded-xl ro-inspector-glass p-1 z-30 flex flex-col gap-0.5 text-xs">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={backupBusy}
                      onClick={() => {
                        setMoreActionsOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-[#cbd5e1] hover:text-slate-50 hover:bg-white/[0.06] text-left cursor-pointer disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Import JSON</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={backupBusy}
                      onClick={() => {
                        setMoreActionsOpen(false);
                        void handleExport();
                      }}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-[#cbd5e1] hover:text-slate-50 hover:bg-white/[0.06] text-left cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Export JSON</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={loading}
                      onClick={() => {
                        setMoreActionsOpen(false);
                        void loadProfiles();
                      }}
                      className="flex items-center gap-2 px-3 py-2 rounded-lg text-[#cbd5e1] hover:text-slate-50 hover:bg-white/[0.06] text-left cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                      <span>Refresh List</span>
                    </button>
                  </div>
                )}
              </div>

              {profiles.length > 0 && <button
                type="button"
                onClick={openAddModal}
                className="ro-btn-primary h-[34px] px-3 text-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Account</span>
              </button>}
            </div>
          </header>

          {profiles.length > 0 && (
            <div className="account-filters flex flex-wrap items-center gap-2 min-w-0" data-expanded={showFilters}>
              <div className="ro-toolbar-search w-44 xl:w-48">
                <Search className="w-3.5 h-3.5 text-cyan-300 shrink-0" aria-hidden="true" />
                <input
                  type="text"
                  placeholder="Search profiles…"
                  aria-label="Search account profiles"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="text-[#9ba6b8] hover:text-slate-50 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button type="button" className="account-filters-toggle ro-btn-ghost" aria-expanded={showFilters}
                onClick={() => setShowFilters((open) => !open)}>
                {showFilters ? 'Hide filters' : 'Filters'}{(starredOnly || selectedRegion !== 'all' || selectedTierFilter || sortBy !== 'rank-desc' || queueMode !== 'solo') && ' •'}
              </button>
              <button
                type="button"
                aria-pressed={starredOnly}
                onClick={() => setStarredOnly((v) => !v)}
                className={`h-[34px] px-2.5 rounded-[10px] border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition shrink-0 ${
                  starredOnly
                    ? 'bg-cyan-500/18 border-cyan-400/35 text-cyan-200'
                    : 'bg-white/[0.045] hover:bg-white/[0.08] border-white/[0.09] text-[#cbd5e1]'
                }`}
              >
                <Star className={`w-3.5 h-3.5 text-cyan-300 ${starredOnly ? 'fill-current' : ''}`} aria-hidden="true" />
                <span>Starred</span>
                <span className="px-1 rounded bg-white/[0.08] text-[11px] tabular-nums">{starredCount}</span>
              </button>

              <GlassSelect
                value={selectedRegion}
                onChange={setSelectedRegion}
                ariaLabel="Filter by region"
                menuTitle="Filter by server region"
                active={selectedRegion !== 'all'}
                layout="grid"
                columns={2}
                searchable={false}
                minMenuWidth={350}
                options={REGIONS.map((r) => {
                  const regionCount =
                    r.value === 'all'
                      ? profiles.length
                      : profiles.filter((p) => (p.region || '').toUpperCase() === r.value.toUpperCase()).length;
                  return {
                    value: r.value,
                    label: r.value === 'all' ? 'All regions' : normalizeRegionLabel(r.value),
                    badge: regionCount,
                    spanFull: r.value === 'all',
                    accentColor: r.value === 'all' ? '#22d3ee' : regionCount > 0 ? '#67e8f9' : undefined,
                    icon:
                      r.value === 'all' ? (
                        <Globe className="w-3.5 h-3.5 text-cyan-300" />
                      ) : (
                        <span className="text-[9px] font-mono font-bold text-cyan-300 leading-none">
                          {r.value}
                        </span>
                      ),
                  };
                })}
              />

              <GlassSelect
                value={selectedTierFilter || 'all'}
                onChange={(val) => setSelectedTierFilter(val === 'all' ? null : val)}
                ariaLabel="Filter by rank tier"
                menuTitle="Rank tier breakdown"
                active={selectedTierFilter !== null}
                layout="grid"
                columns={2}
                searchable={false}
                minMenuWidth={330}
                options={[
                  {
                    value: 'all',
                    label: 'All ranks',
                    description: `${profiles.length} total accounts`,
                    icon: <Trophy className="w-3.5 h-3.5 text-cyan-300" />,
                    badge: profiles.length,
                    accentColor: '#22d3ee',
                    spanFull: true,
                  },
                  ...TIER_ORDER.map((tier) => {
                    const tierCount = distribution[tier] || 0;
                    const accent = TIER_ACCENT[tier] || '#94a3b8';
                    return {
                      value: tier,
                      label: tier,
                      icon: (
                        <img
                          src={`/league/ranks/${tier.toLowerCase()}.png`}
                          alt=""
                          className="w-4.5 h-4.5 object-contain"
                        />
                      ),
                      badge: tierCount,
                      accentColor: tierCount > 0 ? accent : undefined,
                      meter: profiles.length > 0 ? tierCount / profiles.length : 0,
                      spanFull: tier === 'Unranked',
                    };
                  }),
                ]}
              />

              <GlassSelect
                value={sortBy}
                onChange={(val) => setSortBy(val as AccountSortMode)}
                ariaLabel="Sort accounts"
                menuTitle="Sort account profiles"
                searchable={false}
                minMenuWidth={250}
                options={[
                  {
                    value: 'rank-desc',
                    label: 'Highest Rank',
                    description: 'Solo/Duo tier and LP descending',
                    accentColor: '#22d3ee',
                    icon: <Trophy className="w-3.5 h-3.5 text-cyan-300" />,
                  },
                  {
                    value: 'lp',
                    label: 'League Points',
                    description: 'Highest raw LP at top',
                    accentColor: '#67e8f9',
                    icon: <Star className="w-3.5 h-3.5 text-cyan-300" />,
                  },
                  {
                    value: 'be-desc',
                    label: 'Blue Essence',
                    description: 'Most BE wallet balance first',
                    accentColor: '#38bdf8',
                    icon: <img src="/league/blue-essence.svg" alt="" className="w-3.5 h-3.5 object-contain" />,
                  },
                  {
                    value: 'honor-desc',
                    label: 'Honor Level',
                    description: 'Highest seasonal honor level',
                    accentColor: '#34d399',
                    icon: <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />,
                  },
                  {
                    value: 'name',
                    label: 'Name (A–Z)',
                    description: 'Alphabetical profile label',
                    icon: <ArrowDownAZ className="w-3.5 h-3.5 text-[#9ba6b8]" />,
                  },
                ]}
              />

              <div className="flex items-center p-0.5 rounded-[10px] bg-white/[0.045] border border-white/[0.09] text-xs h-[34px] shrink-0" role="group" aria-label="Ranked queue mode">
                <button
                  type="button"
                  aria-pressed={queueMode === 'solo'}
                  onClick={() => setQueueMode('solo')}
                  className={`h-full px-2 rounded-lg font-semibold cursor-pointer transition ${
                    queueMode === 'solo' ? 'bg-cyan-500/18 text-cyan-200' : 'text-[#9ba6b8] hover:text-slate-50'
                  }`}
                >
                  Solo
                </button>
                <button
                  type="button"
                  aria-pressed={queueMode === 'flex'}
                  onClick={() => setQueueMode('flex')}
                  className={`h-full px-2 rounded-lg font-semibold cursor-pointer transition ${
                    queueMode === 'flex' ? 'bg-cyan-500/18 text-cyan-200' : 'text-[#9ba6b8] hover:text-slate-50'
                  }`}
                >
                  Flex
                </button>
              </div>
            </div>
          )}

          {/* Connected Riot Client Banner */}
          {connectedAccount?.available && (
            <div className="ro-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-cyan-400/35">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-400/35 grid place-items-center text-cyan-300 shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0 text-xs">
                  <div className="font-bold text-slate-50 truncate">
                    Riot Client Active:{' '}
                    <span className="text-cyan-300">
                      {streamerMode ? `Private profile${connectedAccount.region ? ` · ${normalizeRegionLabel(connectedAccount.region)}` : ''}` : connectedAccount.riotId || 'Connected Account'}
                    </span>
                    {!streamerMode && connectedAccount.region && (
                      <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-white/[0.07] text-[#9ba6b8]">
                        {normalizeRegionLabel(connectedAccount.region)}
                      </span>
                    )}
                  </div>
                  <div className="text-[#9ba6b8] truncate">
                    Save this session with "Stay signed in" checked to enable 1-click switching.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveCurrentSession()}
                disabled={savingSession}
                className="h-8 px-3.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/15 border border-cyan-400/35 text-xs font-bold text-cyan-300 flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
              >
                {savingSession ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                <span>{savingSession ? 'Saving…' : 'Save Current Login'}</span>
              </button>
            </div>
          )}

          {/* Main Content: Cards Grid + Right Account Details Inspector */}
          {profiles.length > 0 && (loading || loadError) && (
            <RefreshIndicator
              refreshing={loading}
              label="Syncing saved accounts & ranks…"
              error={loadError || null}
              onRetry={() => void loadProfiles()}
            />
          )}

          {loading && profiles.length === 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start" role="status" aria-busy="true" aria-label="Loading saved accounts">
              <div className="account-grid">
                <SkeletonCard rows={2} />
                <SkeletonCard rows={2} />
                <SkeletonCard rows={2} />
                <SkeletonCard rows={2} />
              </div>
              <SkeletonCard rows={5} />
            </div>
          ) : profiles.length === 0 && loadError ? (
            <StatePanel
              kind="error"
              icon={Users}
              title="Could not load saved accounts"
              description={loadError}
              action={
                <button type="button" onClick={() => void loadProfiles()} className="ro-btn-primary h-9 px-4 text-xs cursor-pointer">
                  <RefreshCw className="w-4 h-4" />
                  <span>Retry</span>
                </button>
              }
            />
          ) : profiles.length === 0 ? (
            <StatePanel
              kind="empty"
              icon={Users}
              title="No saved accounts yet"
              description="Add your League accounts or save the active Riot Client login to switch between accounts in one click."
              action={
                <button type="button" onClick={openAddModal} className="ro-btn-primary h-9 px-4 text-xs cursor-pointer">
                  <Plus className="w-4 h-4" />
                  <span>Add Account</span>
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 items-start">
              <div>
                {displayedProfiles.length === 0 ? (
                  <EmptyState
                    icon={Info}
                    title="No accounts match these filters"
                    description="Clear your search query or reset filters to see all saved accounts."
                    action={
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setSelectedTierFilter(null);
                          setSelectedRegion('all');
                          setStarredOnly(false);
                        }}
                        className="ro-btn-ghost h-8 px-4 text-xs cursor-pointer"
                      >
                        Reset Filters
                      </button>
                    }
                  />
                ) : (
                  <div className={viewMode === 'grid' ? 'account-grid' : 'space-y-2.5'}>
                    {displayedProfiles.map((profile, index) => {
                      const resolvedName = resolveDisplayName(profile, index);
                      return (
                        <AccountCard
                          key={profile.id}
                          profile={profile}
                          resolvedDisplayName={resolvedName}
                          queueMode={queueMode}
                          viewMode={viewMode}
                          isActive={profile.id === activeProfileId}
                          isSelected={profile.id === effectiveSelectedId}
                          isConnectedInClient={isConnectedProfile(profile)}
                          isSwitching={switchingId === profile.id}
                          switchingBusy={switchingId !== null}
                          savingSession={savingSession}
                          status={statuses[profile.id]}
                          copiedId={copiedId}
                          menuOpen={openMenuId === profile.id}
                          onSelect={() => setSelectedProfileId(profile.id)}
                          onToggleMenu={() => setOpenMenuId(openMenuId === profile.id ? null : profile.id)}
                          onCloseMenu={() => setOpenMenuId(null)}
                          onToggleStar={() => void handleToggleStar(profile)}
                          onCopyRiotId={(name) => handleCopyRiotId(name, profile.id)}
                          onEdit={() => openEditModal(profile)}
                          onSwitch={() => handleRequestSwitch(profile)}
                          onSaveSession={() => void handleSaveCurrentSession()}
                          onDelete={() => handleDelete(profile)}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="lg:sticky lg:top-0">
                <AccountDetailsDrawer
                  profile={selectedProfile}
                  resolvedDisplayName={selectedDisplayName}
                  queueMode={queueMode}
                  isActive={Boolean(selectedProfile && selectedProfile.id === activeProfileId)}
                  isConnectedInClient={Boolean(selectedProfile && isConnectedProfile(selectedProfile))}
                  isSwitching={Boolean(selectedProfile && switchingId === selectedProfile.id)}
                  switchingBusy={switchingId !== null}
                  savingSession={savingSession}
                  loading={loading}
                  status={selectedProfile ? statuses[selectedProfile.id] : undefined}
                  copied={Boolean(selectedProfile && copiedId === selectedProfile.id)}
                  onCopyRiotId={() => handleCopyRiotId(selectedDisplayName, selectedProfile?.id)}
                  onToggleStar={() => selectedProfile && void handleToggleStar(selectedProfile)}
                  onEdit={() => selectedProfile && openEditModal(selectedProfile)}
                  onRefresh={() => void loadProfiles()}
                  onSwitch={() => selectedProfile && handleRequestSwitch(selectedProfile)}
                  onSaveSession={() => void handleSaveCurrentSession()}
                  onSaveNotes={handleSaveNotes}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <AccountProfileModal
        open={isModalOpen}
        editingProfile={editingProfile}
        connectedAccount={connectedAccount}
        form={modalForm}
        regions={REGIONS}
        streamerMode={streamerMode}
        busy={modalBusy}
        error={modalError}
        onChange={setModalForm}
        onClose={() => { if (!modalBusy) setIsModalOpen(false); }}
        onSubmit={handleSaveModal}
      />
    </>
  );
}
