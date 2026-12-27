import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crown,
  Image,
  Library,
  Loader2,
  Paintbrush,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  UserRound,
  X,
  XCircle,
} from 'lucide-react';
import GlassSelect from '../components/GlassSelect';
import {
  fetchDDProfileIcons,
  fetchDDragonVersion,
  fetchLCUBackgroundChampions,
  fetchLCUBackgroundSkins,
  fetchLCUOwnedProfileIcons,
  fetchLCUProfileIconMetadata,
  fetchLCUProfileRegalia,
  applyLCUProfileRegalia,
  applyProfilePreset,
  deleteProfilePreset,
  fetchCurrentProfileBackground,
  fetchProfilePresets,
  previewProfilePreset,
  saveProfilePreset,
  fetchLCUProfile,
  type LCUSummoner,
  type ProfilePreset,
  type DDProfileIcon,
  type ProfileRegaliaInventory,
} from '../api';
import { RiotAssetImage } from '../components/riotAssets';
import type { ConfirmAction } from '../types';
import ConfirmModal from '../components/ConfirmModal';
import { ActionFeedback, ContextPanel, EmptyState, type FeedbackState, ProfileAvatar, StatusBadge, WorkspaceSection } from '../components/DesignPrimitives';
import { DisabledHint, OfflineStandby, RefreshIndicator, SkeletonRowList, StateBanner, StatePanel } from '../components/StatePrimitives';
import PageHeader from '../components/PageHeader';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { errorMessage } from '../lib/errors';

type CatalogueEntry = { id: number; name: string; previewAssetPath?: string };
type StudioTool = 'background' | 'icon' | 'regalia' | 'presets';

async function postJSON(path: string, body: object) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the profile change.');
}

export default function ProfileStudio({ remoteClient: _remoteClient = false }: { remoteClient?: boolean } = {}) {
  const { connected, qol, refresh, streamerMode } = useLCUConnection();
  const [tool, setTool] = useState<StudioTool>('background');
  const [champions, setChampions] = useState<CatalogueEntry[]>([]);
  const [skins, setSkins] = useState<CatalogueEntry[]>([]);
  const [selectedChampion, setSelectedChampion] = useState(0);
  const [selectedSkin, setSelectedSkin] = useState(0);
  const [currentBackgroundSkinId, setCurrentBackgroundSkinId] = useState(0);
  const [equippedBackground, setEquippedBackground] = useState<{ skinId: number; name?: string; previewAssetPath?: string; splashAssetPath?: string } | null>(null);
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [catalogueError, setCatalogueError] = useState('');
  const [profileIcons, setProfileIcons] = useState<DDProfileIcon[]>([]);
  const [ownedIconIds, setOwnedIconIds] = useState<Set<number>>(() => new Set());
  const [ownershipKnown, setOwnershipKnown] = useState(false);
  const [selectedIcon, setSelectedIcon] = useState(0);
  const [ddVersion, setDDVersion] = useState('');
  const [iconQuery, setIconQuery] = useState('');
  const [iconFilter, setIconFilter] = useState<'all' | 'owned'>('all');
  const [iconLimit, setIconLimit] = useState(72);
  const [iconsLoading, setIconsLoading] = useState(true);
  const [iconsError, setIconsError] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const statusRef = useRef<HTMLTextAreaElement>(null);
  const [profilePresets, setProfilePresets] = useState<ProfilePreset[]>([]);
  const [presetName, setPresetName] = useState('My profile');
  const [presetBusy, setPresetBusy] = useState('');
  const [regalia, setRegalia] = useState<ProfileRegaliaInventory | null>(null);
  const [regaliaLoading, setRegaliaLoading] = useState(false);
  const [regaliaError, setRegaliaError] = useState('');
  const [selectedTitleId, setSelectedTitleId] = useState(0);
  const [selectedTokenIds, setSelectedTokenIds] = useState<number[]>([]);
  const [selectedBannerAccent, setSelectedBannerAccent] = useState('');
  const [selectedCrestId, setSelectedCrestId] = useState(0);
  const [regaliaBusy, setRegaliaBusy] = useState(false);
  const [confirmModal, setConfirmModal] = useState<ConfirmAction | null>(null);
  const [summoner, setSummoner] = useState<LCUSummoner | null>(null);

  useEffect(() => {
    if (!connected) { setSummoner(null); return; }
    void fetchLCUProfile().then((p) => setSummoner(p.summoner)).catch(() => setSummoner(null));
  }, [connected]);

  const loadIcons = useCallback(async () => {
    setIconsLoading(true);
    setIconsError('');
    try {
      const [versionResult, ddragonResult, metadataResult, inventoryResult] = await Promise.allSettled([
        fetchDDragonVersion(),
        fetchDDProfileIcons(),
        connected ? fetchLCUProfileIconMetadata() : Promise.reject(new Error('LCU offline')),
        connected ? fetchLCUOwnedProfileIcons() : Promise.reject(new Error('LCU offline')),
      ]);
      if (versionResult.status === 'fulfilled') setDDVersion(versionResult.value.version);
      const owned = new Set<number>();
      if (inventoryResult.status === 'fulfilled') {
        inventoryResult.value.iconIds.forEach((id) => owned.add(Number(id)));
        setOwnershipKnown(inventoryResult.value.complete);
      } else {
        setOwnershipKnown(false);
      }
      if ((qol?.profileIconId || 0) > 0) owned.add(qol!.profileIconId);
      const entries = new Map<number, DDProfileIcon>();
      if (metadataResult.status === 'fulfilled') {
        metadataResult.value.forEach((entry) => entries.set(entry.id, {
          id: entry.id,
          image: { full: '', sprite: '', group: 'profileicon' },
          name: entry.title || `Profile icon ${entry.id}`,
          lcuImagePath: entry.imagePath,
        }));
      }
      if (ddragonResult.status === 'fulfilled') {
        Object.values(ddragonResult.value.data || {}).forEach((entry) => {
          if (!entries.has(entry.id)) entries.set(entry.id, entry);
        });
      }
      owned.forEach((id) => {
        if (!entries.has(id)) entries.set(id, { id, image: { full: '', sprite: '', group: 'profileicon' }, name: `Profile icon ${id}` });
      });
      setOwnedIconIds(owned);
      const catalogue = [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
      setProfileIcons(catalogue);
      setSelectedIcon(qol?.profileIconId || 0);
      if (!catalogue.length) setIconsError('League did not return a profile-icon catalogue for this League patch.');
    } catch (reason) {
      setIconsError(errorMessage(reason, 'The owned icon catalogue could not be loaded.'));
    } finally {
      setIconsLoading(false);
    }
  }, [connected, qol?.profileIconId]);

  useEffect(() => { void loadIcons(); }, [loadIcons]);

  const loadPresets = useCallback(async () => {
    if (!connected) return;
    try { setProfilePresets(await fetchProfilePresets()); } catch { /* Keep the studio usable when the store is unavailable. */ }
  }, [connected]);
  useEffect(() => { void loadPresets(); }, [loadPresets]);

  useEffect(() => {
    if (qol?.statusMessage !== undefined) setStatusMessage(qol.statusMessage || '');
  }, [qol?.statusMessage]);

  useEffect(() => {
    const field = statusRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(Math.max(field.scrollHeight, 52), 180)}px`;
  }, [statusMessage]);

  const loadRegalia = useCallback(async () => {
    if (!connected) { setRegalia(null); setRegaliaError(''); return; }
    setRegaliaLoading(true);
    setRegaliaError('');
    try {
      const next = await fetchLCUProfileRegalia();
      setRegalia(next);
      const current = next.current || {};
      const title = current.title && typeof current.title === 'object' ? Number((current.title as Record<string, unknown>).itemId) : Number(current.title);
      const top = Array.isArray(current.topChallenges) ? current.topChallenges.map((entry) => Number((entry as { id?: unknown })?.id)).filter((id) => id > 0).slice(0, 3) : [];
      setSelectedTitleId(title > 0 ? title : 0);
      setSelectedTokenIds(top);
      setSelectedBannerAccent(String(current.bannerId || current.bannerAccent || ''));
      setSelectedCrestId(Number(current.selectedPrestigeCrest) || 0);
    } catch (err) {
      setRegalia(null);
      setRegaliaError(errorMessage(err, 'Regalia inventory is unavailable right now.'));
    } finally {
      setRegaliaLoading(false);
    }
  }, [connected]);

  useEffect(() => {
    if (!connected) { setRegalia(null); setEquippedBackground(null); return; }
    void fetchCurrentProfileBackground().then((res) => {
      if (res?.backgroundSkinId) {
        setCurrentBackgroundSkinId(res.backgroundSkinId);
        setEquippedBackground({
          skinId: res.backgroundSkinId,
          name: res.name,
          previewAssetPath: res.previewAssetPath,
          splashAssetPath: res.splashAssetPath,
        });
      }
    }).catch(() => {});
    void loadRegalia();
  }, [connected, loadRegalia]);

  useEffect(() => {
    if (!connected || champions.length) return;
    setCatalogueLoading(true);
    fetchLCUBackgroundChampions()
      .then((body) => setChampions((Array.isArray(body) ? body : Object.values(body || {}))
        .map((raw) => {
          const entry = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
          return { id: Number(entry.id), name: String(entry.name || `Champion ${entry.id}`) };
        })
        .filter((entry: CatalogueEntry) => entry.id > 0 && entry.id < 60000)
        .sort((a: CatalogueEntry, b: CatalogueEntry) => a.name.localeCompare(b.name))))
      .catch((reason) => setCatalogueError(errorMessage(reason, 'Champion catalogue is unavailable.')))
      .finally(() => setCatalogueLoading(false));
  }, [champions.length, connected]);

  const effectivePreviewChampion = selectedChampion || (currentBackgroundSkinId > 0 ? Math.floor(currentBackgroundSkinId / 1000) : 0);

  useEffect(() => {
    if (!effectivePreviewChampion) { setSkins([]); setSelectedSkin(0); return; }
    setCatalogueLoading(true);
    setCatalogueError('');
    fetchLCUBackgroundSkins(effectivePreviewChampion)
      .then((body) => setSkins((Array.isArray(body) ? body : Object.values(body || {}))
        .map((raw) => {
          const entry = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
          return { id: Number(entry.id), name: String(entry.name || `Skin ${entry.id}`), previewAssetPath: String(entry.previewAssetPath || '') };
        })
        .filter((entry: CatalogueEntry) => entry.id > 0)
        .sort((a: CatalogueEntry, b: CatalogueEntry) => a.name.localeCompare(b.name))))
      .catch((reason) => setCatalogueError(errorMessage(reason, 'Skin catalogue is unavailable.')))
      .finally(() => setCatalogueLoading(false));
  }, [effectivePreviewChampion]);

  const matchingIcons = useMemo(() => {
    const query = iconQuery.trim().toLowerCase();
    return profileIcons.filter((icon) => (iconFilter === 'all' || ownedIconIds.has(icon.id)) && (!query || icon.name.toLowerCase().includes(query) || String(icon.id).includes(query)));
  }, [iconFilter, iconQuery, ownedIconIds, profileIcons]);
  const visibleIcons = matchingIcons.slice(0, iconLimit);
  const selectedBackground = skins.find((entry) => entry.id === selectedSkin);
  const selectedIconEntry = profileIcons.find((entry) => entry.id === selectedIcon);
  const selectedTitleName = regalia?.titles.find((t) => Number(t.id) === selectedTitleId)?.name;

  const apply = async () => {
    const background = tool === 'background';
    if ((background && !selectedSkin) || (!background && (!selectedIcon || !ownedIconIds.has(selectedIcon)))) return;
    setBusy(true);
    setFeedback({ tone: 'working', message: background ? 'Applying profile background…' : 'Applying profile icon…' });
    try {
      await postJSON(background ? '/api/lcu/profile-background' : '/api/lcu/profile-icon', background ? { skinId: selectedSkin } : { iconId: selectedIcon });
      if (background) setCurrentBackgroundSkinId(selectedSkin);
      await refresh();
      setFeedback({ tone: 'success', message: background ? `${selectedBackground?.name || 'Background'} applied.` : `${selectedIconEntry?.name || 'Profile icon'} applied.` });
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'League rejected the profile change.') });
    } finally {
      setBusy(false);
    }
  };

  const savePreset = async () => {
    if (!presetName.trim()) return;
    setPresetBusy('save');
    try {
      const crest = regalia?.crests.find((entry) => Number(entry.id) === selectedCrestId);
      const banner = regalia?.banners.find((entry) => entry.id === selectedBannerAccent);
      const saved = await saveProfilePreset({
        id: `profile-${Date.now().toString(36)}`,
        name: presetName.trim(),
        iconId: selectedIcon || undefined,
        backgroundSkinId: selectedSkin || undefined,
        titleId: selectedTitleId || undefined,
        tokenIds: selectedTokenIds,
        bannerAccent: selectedBannerAccent || undefined,
        preferredBannerType: banner?.regaliaType,
        preferredCrestType: crest?.regaliaType,
        selectedPrestigeCrest: selectedCrestId || undefined,
        statusMessage: statusMessage.slice(0, 255),
      });
      setProfilePresets((current) => [...current.filter((entry) => entry.id !== saved.id), saved]);
      setFeedback({ tone: 'success', message: 'Profile preset saved locally.' });
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'Could not save profile preset.') });
    } finally {
      setPresetBusy('');
    }
  };

  const applyRegalia = async () => {
    if (!regalia) return;
    const crest = regalia.crests.find((entry) => Number(entry.id) === selectedCrestId);
    const banner = regalia.banners.find((entry) => entry.id === selectedBannerAccent);
    setRegaliaBusy(true);
    try {
      const result = await applyLCUProfileRegalia({
        titleId: selectedTitleId || undefined,
        tokenIds: selectedTokenIds,
        bannerAccent: selectedBannerAccent || undefined,
        preferredBannerType: banner?.regaliaType,
        preferredCrestType: crest?.regaliaType,
        selectedPrestigeCrest: selectedCrestId || undefined,
      });
      const partial = Object.values(result.results).some((value) => value.startsWith('failed') || value.startsWith('skipped') || value.startsWith('unavailable') || value.startsWith('waiting'));
      setFeedback({ tone: partial ? 'error' : 'success', message: partial ? 'Some identity fields could not be applied; League ownership was preserved.' : 'Profile title, tokens, banner, and crest applied.' });
      await refresh();
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'League rejected the regalia change.') });
    } finally {
      setRegaliaBusy(false);
    }
  };

  const requestApplyRegalia = () => {
    if (!regalia) return;
    const title = regalia.titles.find((entry) => Number(entry.id) === selectedTitleId)?.name || 'No change';
    const tokens = selectedTokenIds.length
      ? selectedTokenIds.map((id) => regalia.tokens.find((entry) => Number(entry.id) === id)?.name || `Token #${id}`).join(', ')
      : 'No change';
    const banner = regalia.banners.find((entry) => entry.id === selectedBannerAccent)?.name || 'No change';
    const crest = regalia.crests.find((entry) => Number(entry.id) === selectedCrestId)?.name || 'No change';
    setConfirmModal({
      open: true,
      title: 'Preview profile identity changes',
      message: [`Title: ${title}`, `Challenge tokens: ${tokens}`, `Banner: ${banner}`, `Crest: ${crest}`, '', 'League ownership is revalidated immediately before each field is applied.'].join('\n'),
      actionLabel: 'Apply owned regalia',
      danger: false,
      onConfirm: () => {
        setConfirmModal(null);
        void applyRegalia();
      },
    });
  };

  const requestApplyPreset = async (preset: ProfilePreset) => {
    setPresetBusy(`apply:${preset.id}`);
    try {
      const preview = await previewProfilePreset(preset.id);
      const current = (preview.current && typeof preview.current === 'object' ? preview.current : {}) as Record<string, unknown>;
      const currentRegalia = current.regalia && typeof current.regalia === 'object' ? current.regalia as Record<string, unknown> : {};
      const currentTokens = Array.isArray(currentRegalia.topChallenges) ? currentRegalia.topChallenges.map((entry) => (entry as { id?: unknown })?.id).filter(Boolean).join(', ') : 'unchanged';
      const proposedTokens = preset.tokenIds?.length ? preset.tokenIds.join(', ') : 'unchanged';
      const diffLines = [
        'Review identity changes before applying to League:',
        '',
        `• Icon: ${String(current.iconId || 'unchanged')} → ${preset.iconId || 'unchanged'}`,
        `• Background: ${String(current.backgroundSkinId || 'unchanged')} → ${preset.backgroundSkinId || 'unchanged'}`,
        `• Title: ${String(currentRegalia.title || 'unchanged')} → ${preset.titleId || 'unchanged'}`,
        `• Tokens: ${currentTokens} → ${proposedTokens}`,
        `• Banner: ${String(currentRegalia.bannerAccent || currentRegalia.bannerId || 'unchanged')} → ${preset.bannerAccent || 'unchanged'}`,
        `• Crest: ${String(currentRegalia.selectedPrestigeCrest || 'unchanged')} → ${preset.selectedPrestigeCrest || 'unchanged'}`,
        `• Status: ${String(current.statusMessage || 'unchanged')} → ${preset.statusMessage || 'unchanged'}`,
      ].join('\n');

      setConfirmModal({
        open: true,
        title: `Apply Preset "${preset.name}"`,
        message: diffLines,
        actionLabel: 'Apply Preset',
        danger: false,
        onConfirm: async () => {
          setConfirmModal(null);
          try {
            const result = await applyProfilePreset(preset.id, preview.previewId);
            const partial = Object.values(result.results || {}).some((value) => value.startsWith('failed') || value.startsWith('skipped') || value.startsWith('unavailable') || value.startsWith('waiting'));
            setFeedback({ tone: partial ? 'error' : 'success', message: partial ? 'Preset partially applied; review per-field result.' : 'Profile preset applied.' });
            await refresh();
          } catch (err) {
            setFeedback({ tone: 'error', message: errorMessage(err, 'Could not apply profile preset.') });
          }
        },
      });
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'Could not prepare preset diff.') });
    } finally {
      setPresetBusy('');
    }
  };

  const requestDeletePreset = (preset: ProfilePreset) => {
    setConfirmModal({
      open: true,
      title: 'Delete Preset',
      message: `Delete profile preset "${preset.name}"? This action cannot be undone.`,
      actionLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        setConfirmModal(null);
        setPresetBusy(`delete:${preset.id}`);
        void deleteProfilePreset(preset.id)
          .then(() => setProfilePresets((current) => current.filter((entry) => entry.id !== preset.id)))
          .catch((reason) => setFeedback({ tone: 'error', message: errorMessage(reason, 'Could not delete preset.') }))
          .finally(() => setPresetBusy(''));
      },
    });
  };

  // Challenge Token Slot Handlers
  const handleAssignToken = (slotIndex: number, tokenId: number) => {
    setSelectedTokenIds((prev) => {
      const next = [...prev];
      if (tokenId === 0) {
        next.splice(slotIndex, 1);
      } else {
        next[slotIndex] = tokenId;
      }
      return next.filter((id) => id > 0).slice(0, 3);
    });
  };

  return (
    <div className="profile-studio-page">
      <PageHeader
        variant="collection"
        icon={UserRound}
        eyebrow="SUMMONER IDENTITY"
        title="Profile studio"
        description="Choose, preview, and apply your League identity without leaving the workspace."
        meta={<StatusBadge tone={connected ? 'live' : 'neutral'} pulse={connected}>{connected ? 'League connected' : 'League offline'}</StatusBadge>}
      />

      {!connected ? (
        <OfflineStandby
          icon={UserRound}
          title="Connect League to customize your profile"
          description="Sign in through Riot Client to load your owned splash backdrops, summoner icons, ranked regalia, and presets."
          primaryAction={
            <button type="button" className="btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('riftops:navigate', { detail: 'play' }))}>
              Open Play &amp; Queue
            </button>
          }
          highlights={[
            { icon: Image, title: 'Splash Backdrops', detail: 'Browse owned skins and preview custom profile backdrops live.' },
            { icon: Sparkles, title: 'Summoner Icons', detail: 'Search unlocked icons and apply changes cleanly with preview.' },
            { icon: Crown, title: 'Regalia & Challenge Titles', detail: 'Customize prestige banners, challenge tokens, and identity presets.' },
          ]}
        />
      ) : <div className="profile-studio-page__layout">
        <section className="profile-studio-page__workspace">
          {/* Sub-Navigation Category Tabs */}
          <nav className="profile-studio-page__tools" aria-label="Profile customization categories">
            <button
              type="button"
              className={tool === 'background' ? 'is-active' : ''} aria-current={tool === 'background' ? 'page' : undefined}
              onClick={() => { setTool('background'); setFeedback(null); }}
            >
              <Paintbrush />
              <span>
                <strong>Background Artwork</strong>
                <small>Champion & skin scenes</small>
              </span>
            </button>
            <button
              type="button"
              className={tool === 'icon' ? 'is-active' : ''} aria-current={tool === 'icon' ? 'page' : undefined}
              onClick={() => { setTool('icon'); setFeedback(null); }}
            >
              <UserRound />
              <span>
                <strong>Profile Icon</strong>
                <small>{ownedIconIds.size} owned icons</small>
              </span>
            </button>
            <button
              type="button"
              className={tool === 'regalia' ? 'is-active' : ''} aria-current={tool === 'regalia' ? 'page' : undefined}
              onClick={() => { setTool('regalia'); setFeedback(null); }}
            >
              <Crown />
              <span>
                <strong>Regalia & Banners</strong>
                <small>Titles, tokens & crests</small>
              </span>
            </button>
            <button
              type="button"
              className={tool === 'presets' ? 'is-active' : ''} aria-current={tool === 'presets' ? 'page' : undefined}
              onClick={() => { setTool('presets'); setFeedback(null); }}
            >
              <Sliders />
              <span>
                <strong>Presets & Status</strong>
                <small>{profilePresets.length} saved presets</small>
              </span>
            </button>
          </nav>

          {/* TAB 1: BACKGROUND ARTWORK */}
          {tool === 'background' && (
            <WorkspaceSection eyebrow="SELECT" title="Choose the scene" description="Champion first, then the skin. Your choice appears in the live summoner inspector before applying.">
              <div className="profile-studio-page__selectors">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#aeb8c9]">Champion</span>
                  <GlassSelect
                    variant="field"
                    value={String(selectedChampion || '')}
                    disabled={!connected || catalogueLoading}
                    ariaLabel="Champion"
                    onChange={(val) => { setSelectedChampion(Number(val)); setSelectedSkin(0); setFeedback(null); }}
                    options={[
                      { value: '', label: 'Choose champion' },
                      ...champions.map((entry) => ({
                        value: String(entry.id),
                        label: entry.name,
                        icon: <img src={`/lol-game-data/assets/v1/champion-icons/${entry.id}.png`} alt="" className="w-4.5 h-4.5 rounded object-cover" />,
                      })),
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#aeb8c9]">Skin</span>
                  <GlassSelect
                    variant="field"
                    value={String(selectedSkin || '')}
                    disabled={!selectedChampion || catalogueLoading}
                    ariaLabel="Skin"
                    onChange={(val) => { setSelectedSkin(Number(val)); setFeedback(null); }}
                    options={[
                      { value: '', label: 'Choose skin' },
                      ...skins.map((entry) => ({ value: String(entry.id), label: entry.name })),
                    ]}
                  />
                </div>
              </div>
              {catalogueLoading && <RefreshIndicator refreshing label="Loading League cosmetics…" />}
              {catalogueError && <StateBanner kind="partial-error" compact message={catalogueError} />}

              {/* Quick Visual Scene Grid eliminating vertical void */}
              <div className="mt-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold uppercase tracking-wider text-slate-400">
                    {effectivePreviewChampion
                      ? `${champions.find((c) => c.id === effectivePreviewChampion)?.name || 'Equipped Champion'} Scenes (${skins.length})`
                      : 'Quick Champion Picks'}
                  </span>
                  {selectedChampion > 0 && (
                    <button
                      type="button"
                      onClick={() => { setSelectedChampion(0); setSelectedSkin(0); }}
                      className="text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer"
                    >
                      Equipped Champion
                    </button>
                  )}
                </div>

                {skins.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {skins.slice(0, 9).map((skin) => {
                      const active = (selectedSkin || currentBackgroundSkinId) === skin.id;
                      return (
                        <button
                          key={skin.id}
                          type="button"
                          onClick={() => {
                            if (!selectedChampion && effectivePreviewChampion) setSelectedChampion(effectivePreviewChampion);
                            setSelectedSkin(skin.id);
                            setFeedback(null);
                          }}
                          className={`group relative rounded-xl overflow-hidden border text-left transition-colors cursor-pointer bg-[#0b0d18] ${
                            active
                              ? 'border-cyan-400 ring-1 ring-cyan-400/50'
                              : 'border-white/10 hover:border-white/25'
                          }`}
                        >
                          <div className="h-20 w-full relative overflow-hidden bg-white/[0.04]">
                            <RiotAssetImage
                              path={skin.previewAssetPath}
                              alt={skin.name}
                              loading="lazy"
                              className="w-full h-full object-cover object-center group-hover:scale-[1.04] transition-transform"
                              fallback={
                                <div className="w-full h-full grid place-items-center text-slate-500">
                                  <Image className="w-4 h-4" />
                                </div>
                              }
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d18]/90 via-transparent to-transparent" />
                            {currentBackgroundSkinId === skin.id && (
                              <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-cyan-500/90 text-[9px] font-bold text-white uppercase">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-100 truncate">
                            {skin.name}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : champions.length > 0 ? (
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {champions.slice(0, 12).map((champ) => (
                      <button
                        key={champ.id}
                        type="button"
                        onClick={() => { setSelectedChampion(champ.id); setSelectedSkin(0); }}
                        className="p-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] flex flex-col items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <img
                          src={`/lol-game-data/assets/v1/champion-icons/${champ.id}.png`}
                          alt={champ.name}
                          className="w-9 h-9 rounded-lg object-cover"
                        />
                        <span className="text-[10px] font-semibold text-slate-200 truncate w-full text-center">{champ.name}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </WorkspaceSection>
          )}

          {/* TAB 2: PROFILE ICON */}
          {tool === 'icon' && (
            <WorkspaceSection eyebrow="SELECT" title="Profile icon library" description="Browse every official icon. Unowned icons are preview-only; Apply is enabled only for verified account inventory.">
              <div className="profile-studio-page__icon-toolbar">
                <label className="profile-studio-page__search">
                  <Search />
                  <input
                    name="profile-icon-search"
                    autoComplete="off"
                    value={iconQuery}
                    onChange={(event) => { setIconQuery(event.target.value); setIconLimit(72); }}
                    placeholder="Search icons…"
                    aria-label="Search profile icons"
                  />
                  <span>{matchingIcons.length}</span>
                </label>
                <div className="segmented-control" role="group" aria-label="Icon ownership filter">
                  <button type="button" className={iconFilter === 'all' ? 'is-active' : ''} onClick={() => setIconFilter('all')}>
                    All
                  </button>
                  <button type="button" className={iconFilter === 'owned' ? 'is-active' : ''} onClick={() => setIconFilter('owned')}>
                    Owned · {ownedIconIds.size}
                  </button>
                </div>
              </div>
              {!ownershipKnown && !iconsLoading && (
                <p className="profile-studio-page__ownership-note">Ownership is not fully available from League yet. Icons remain preview-only until the client confirms ownership.</p>
              )}
              {iconsLoading && matchingIcons.length === 0 && <SkeletonRowList count={4} />}
              {iconsLoading && matchingIcons.length > 0 && <RefreshIndicator refreshing label="Syncing profile icons…" />}
              {!iconsLoading && iconsError && (
                <EmptyState tone="error" icon={XCircle} title="Icon library unavailable" description={iconsError} action={<button type="button" className="btn-secondary" onClick={() => void loadIcons()}><RefreshCw />Retry</button>} />
              )}
              {!iconsLoading && !iconsError && matchingIcons.length === 0 && (
                <EmptyState
                  icon={Search}
                  title="No matching icons"
                  description={iconQuery ? 'No icons match that name or ID. Clear the search or switch filters.' : 'No owned profile icons match the active filter.'}
                  action={(iconQuery || iconFilter !== 'all') ? <button type="button" className="btn-secondary" onClick={() => { setIconQuery(''); setIconFilter('all'); setIconLimit(72); }}>Reset filters</button> : undefined}
                />
              )}
              {!iconsError && matchingIcons.length > 0 && (
                <div className="profile-studio-page__icon-grid">
                  {visibleIcons.map((icon) => {
                    const selected = icon.id === selectedIcon;
                    const current = icon.id === qol?.profileIconId;
                    const owned = ownedIconIds.has(icon.id);
                    return (
                      <button
                        type="button"
                        key={icon.id}
                        className={`${selected ? 'is-selected' : ''} ${owned ? '' : 'is-unowned'}`}
                        onClick={() => { if (owned) { setSelectedIcon(icon.id); setFeedback(null); } }}
                        aria-pressed={selected}
                        aria-disabled={!owned}
                      >
                        <span>
                          <ProfileAvatar iconId={icon.id} version={ddVersion} size={54} fallback={<UserRound className="w-6 h-6 text-text-dim" />} />
                          {selected && <Check />}
                        </span>
                        <strong>{icon.name}</strong>
                        <small>{current ? 'Current · Owned' : owned ? 'Owned' : 'Not owned · Preview'}</small>
                      </button>
                    );
                  })}
                </div>
              )}
              {visibleIcons.length < matchingIcons.length && (
                <button type="button" className="profile-studio-page__more" onClick={() => setIconLimit((value) => value + 72)}>
                  <Library /> Load more icons ({visibleIcons.length} of {matchingIcons.length})
                </button>
              )}
            </WorkspaceSection>
          )}

          {/* TAB 3: REGALIA & BANNERS */}
          {tool === 'regalia' && (
            <WorkspaceSection eyebrow="REGALIA" title="Titles, challenge tokens & banners" description="Only items returned by League for the signed-in account can be applied. Ownership is rechecked immediately before every change.">
              {regaliaLoading && !regalia ? (
                <SkeletonRowList count={3} />
              ) : regalia ? (
                <div className="profile-studio-page__regalia-editor space-y-5">
                  <div className="profile-studio-page__regalia-grid">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#aeb8c9]">Challenge title</span>
                      <GlassSelect
                        variant="field"
                        ariaLabel="Challenge title"
                        value={String(selectedTitleId || '')}
                        onChange={(val) => setSelectedTitleId(Number(val))}
                        options={[
                          { value: '', label: 'No change' },
                          ...regalia.titles.map((entry) => ({ value: String(entry.id), label: entry.name })),
                        ]}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#aeb8c9]">Banner accent</span>
                      <GlassSelect
                        variant="field"
                        ariaLabel="Banner accent"
                        value={selectedBannerAccent}
                        onChange={setSelectedBannerAccent}
                        options={[
                          { value: '', label: 'No change' },
                          ...regalia.banners.map((entry) => ({ value: String(entry.id), label: entry.name })),
                        ]}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#aeb8c9]">Prestige crest</span>
                      <GlassSelect
                        variant="field"
                        ariaLabel="Prestige crest"
                        value={String(selectedCrestId || '')}
                        onChange={(val) => setSelectedCrestId(Number(val))}
                        options={[
                          { value: '', label: 'No change' },
                          ...regalia.crests.filter((entry) => Number(entry.id) > 0).map((entry) => ({ value: String(entry.id), label: entry.name })),
                        ]}
                      />
                    </div>
                  </div>

                  {/* Visual 3-Slot Challenge Token Picker */}
                  <div className="p-4 rounded-2xl bg-black/40 border border-white/[0.08] space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <strong className="text-xs font-black text-white block">Equipped Challenge Tokens (3 Slots)</strong>
                        <span className="text-[11px] text-text-muted">Pick up to 3 challenge badges displayed on your summoner profile.</span>
                      </div>
                      <span className="text-xs font-mono font-bold text-primary px-2.5 py-0.5 rounded-full bg-primary/10 border border-primary/20">
                        {selectedTokenIds.length}/3 equipped
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      {[0, 1, 2].map((slotIdx) => {
                        const tokenId = selectedTokenIds[slotIdx];
                        const tokenObj = regalia.tokens.find((t) => Number(t.id) === tokenId);
                        return (
                          <div key={slotIdx} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] flex flex-col gap-2 relative group hover:border-primary/40 transition">
                            <div className="flex items-center justify-between text-[11px] text-text-dim font-bold">
                              <span>Slot #{slotIdx + 1}</span>
                              {tokenId ? (
                                <button
                                  type="button"
                                  onClick={() => handleAssignToken(slotIdx, 0)}
                                  className="text-text-dim hover:text-danger p-0.5 transition cursor-pointer"
                                  aria-label={`Clear challenge token slot ${slotIdx + 1}`}
                                  title="Clear token slot"
                                >
                                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2 min-h-[36px]">
                              <Shield className={`w-5 h-5 shrink-0 ${tokenId ? 'text-primary' : 'text-text-dim/40'}`} />
                              <span className="text-xs font-bold text-white truncate">
                                {tokenObj?.name || <em className="text-text-dim font-normal">Empty slot</em>}
                              </span>
                            </div>
                            <GlassSelect
                              variant="field"
                              value={String(tokenId || '')}
                              onChange={(val) => handleAssignToken(slotIdx, Number(val))}
                              ariaLabel={`Select token for slot ${slotIdx + 1}`}
                              options={[
                                { value: '', label: tokenId ? 'Change token…' : '+ Assign token…' },
                                ...regalia.tokens.map((token) => ({
                                  value: String(token.id),
                                  label: token.name,
                                  icon: <Shield className="w-3.5 h-3.5 text-cyan-300" />,
                                })),
                              ]}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="profile-studio-page__regalia-action">
                    <span>
                      <Crown />
                      <small>{regalia.titles.length} titles · {regalia.tokens.length} tokens · {regalia.banners.length} banners · {regalia.crests.length} crests</small>
                    </span>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={regaliaBusy || (!selectedTitleId && !selectedTokenIds.length && !selectedBannerAccent && !selectedCrestId)}
                      onClick={requestApplyRegalia}
                    >
                      {regaliaBusy ? <Loader2 className="animate-spin" /> : <Check />}
                      {regaliaBusy ? 'Applying…' : 'Apply owned regalia'}
                    </button>
                  </div>
                </div>
              ) : (
                <StatePanel
                  compact
                  kind={regaliaError ? 'error' : 'empty'}
                  icon={Crown}
                  title="Regalia catalogue unavailable"
                  description={regaliaError || 'Keep League open and signed in, then refresh to load your owned titles, tokens, banners, and crests.'}
                  action={<button type="button" className="btn-secondary text-xs" onClick={() => void loadRegalia()}><RefreshCw />Retry</button>}
                />
              )}
            </WorkspaceSection>
          )}

          {/* TAB 4: PRESETS & STATUS */}
          {tool === 'presets' && (
            <div className="space-y-4">
              <WorkspaceSection eyebrow="PRESETS" title="Profile presets" description="Save a named identity snapshot and compare its fields before applying. Ownership is checked again by League at apply time.">
                <div className="profile-studio-page__preset-create">
                  <input
                    value={presetName}
                    maxLength={48}
                    onChange={(event) => setPresetName(event.target.value)}
                    aria-label="Profile preset name"
                    placeholder="Preset name"
                  />
                  <button type="button" className="btn-secondary" onClick={() => void savePreset()} disabled={!connected || presetBusy !== '' || !presetName.trim()}>
                    <Sparkles />
                    {presetBusy === 'save' ? 'Saving…' : 'Save current snapshot'}
                  </button>
                </div>
                {profilePresets.length === 0 && (
                  <EmptyState
                    size="compact"
                    icon={Sparkles}
                    title="No saved profile presets"
                    description="Save your current icon, background, regalia, and status above to switch looks in one click."
                  />
                )}
                <div className="profile-studio-page__preset-list">
                  {profilePresets.map((preset) => (
                    <div key={preset.id}>
                      <span>
                        <strong>{preset.name}</strong>
                        <small>
                          {preset.iconId ? `Icon #${preset.iconId}` : 'Icon unchanged'} · {preset.backgroundSkinId ? `Skin #${preset.backgroundSkinId}` : 'Background unchanged'}
                        </small>
                      </span>
                      <button type="button" className="btn-primary" onClick={() => void requestApplyPreset(preset)} disabled={!connected || presetBusy !== ''}>
                        <Check />
                        {presetBusy === `apply:${preset.id}` ? 'Applying…' : 'Preview & apply'}
                      </button>
                      <button
                        type="button"
                        className="btn-danger"
                        onClick={() => requestDeletePreset(preset)}
                        disabled={presetBusy !== ''}
                        aria-label={`Delete ${preset.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </WorkspaceSection>

              <WorkspaceSection eyebrow="STATUS" title="Profile status message" description="Set the custom status text friends see under your summoner name. RiftOps validates the 255-character limit before sending to League.">
                <div className="profile-studio-page__status-editor">
                  <textarea
                    ref={statusRef}
                    value={statusMessage}
                    maxLength={255}
                    rows={2}
                    onChange={(event) => setStatusMessage(event.target.value)}
                    placeholder="What should friends see?"
                    aria-label="Profile status message"
                  />
                  <div>
                    <span>{statusMessage.length}/255</span>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={!connected || busy || statusBusy}
                      onClick={() => {
                        setStatusBusy(true);
                        void postJSON('/api/lcu/status-message', { message: statusMessage.trim() })
                          .then(() => setFeedback({ tone: 'success', message: 'Status message updated.' }))
                          .catch((reason) => setFeedback({ tone: 'error', message: errorMessage(reason, 'League rejected the status message.') }))
                          .finally(() => setStatusBusy(false));
                      }}
                    >
                      <Check />
                      {statusBusy ? 'Applying…' : 'Apply status'}
                    </button>
                  </div>
                </div>
              </WorkspaceSection>
            </div>
          )}
        </section>

        {/* RIGHT PANEL: LIVE AUTHENTIC SUMMONER CARD COMPOSITE */}
        <ContextPanel
          eyebrow="LIVE IDENTITY PREVIEW"
          title={selectedBackground?.name || equippedBackground?.name || (selectedIconEntry?.name ?? 'Summoner Card')}
          description={currentBackgroundSkinId > 0 && tool === 'background' ? `Equipped scene: ${equippedBackground?.name || `#${currentBackgroundSkinId}`}` : "Composite preview of how your summoner card, background artwork, regalia and title appear to others."}
          footer={(
            <>
              <ActionFeedback state={feedback} />
              {tool === 'icon' && selectedIcon > 0 && !ownedIconIds.has(selectedIcon) && (
                <DisabledHint reason="This icon is not owned on your account — only owned icons can be applied." />
              )}
              <div className="ro-inspector__actions">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => {
                    if (tool === 'background') {
                      setSelectedChampion(0);
                      setSelectedSkin(0);
                    } else if (tool === 'icon') {
                      setSelectedIcon(qol?.profileIconId || 0);
                    }
                    setFeedback(null);
                  }}
                >
                  Reset
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!connected || busy || (tool === 'background' ? !selectedSkin : tool === 'icon' ? !selectedIcon || !ownedIconIds.has(selectedIcon) : false)}
                  onClick={() => void apply()}
                >
                  {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
                  {busy ? 'Applying…' : 'Apply to League'}
                </button>
              </div>
            </>
          )}
        >
          {/* Authentic League Summoner Card Composite */}
          <div className="summoner-card-composite relative rounded-2xl overflow-hidden border border-white/12 shadow-2xl bg-[#0b0d18]">
            {/* Background Artwork Banner */}
            <div className="summoner-card-composite__artwork h-44 w-full relative overflow-hidden bg-black/60">
              {(selectedBackground?.previewAssetPath || equippedBackground?.previewAssetPath || equippedBackground?.splashAssetPath) ? (
                <RiotAssetImage
                  path={selectedBackground?.previewAssetPath || equippedBackground?.previewAssetPath || equippedBackground?.splashAssetPath}
                  alt={`${selectedBackground?.name || equippedBackground?.name || 'Profile'} background`}
                  className="w-full h-full object-cover object-center"
                  fallback={<div className="profile-studio-page__preview-empty"><Image /><span>Artwork preview unavailable for this skin</span></div>}
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-b from-slate-950/60 via-[#0f1322] to-[#0b0d18] flex items-center justify-center text-slate-400 text-xs">
                  <span>{currentBackgroundSkinId > 0 ? `Current skin #${currentBackgroundSkinId}` : 'Select a champion skin to preview background'}</span>
                </div>
              )}
              {/* Vignette Overlay */}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0b0d18] via-[#0b0d18]/55 to-transparent" />
            </div>

            {/* Summoner Identity Composite Overlay */}
            <div className="summoner-card-composite__body p-4 pt-0 relative -mt-12 flex flex-col gap-3">
              <div className="flex items-end gap-3">
                {/* Profile Icon Avatar */}
                <div className="relative shrink-0">
                  <div className="w-20 h-20 rounded-full border-2 border-cyan-400/60 shadow-[0_0_20px_rgba(6, 182, 212,0.35)] bg-[#0b0d18] overflow-hidden p-0.5">
                    <ProfileAvatar
                      iconId={selectedIconEntry?.id ?? qol?.profileIconId}
                      version={ddVersion}
                      size={80}
                      className="w-full h-full rounded-full object-cover"
                      loading="eager"
                      fallback={<div className="w-full h-full flex items-center justify-center text-slate-400"><UserRound className="w-8 h-8" /></div>}
                    />
                  </div>
                  {/* Level Pill */}
                  <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-[#0b0d18] border border-cyan-400/45 text-[10px] font-bold text-cyan-200 tabular-nums shadow-md">
                    {summoner?.summonerLevel || 1}
                  </span>
                </div>

                {/* Name & Title */}
                <div className="min-w-0 pb-1">
                  <h3 className="text-sm font-bold text-slate-50 truncate drop-shadow-md">
                    {streamerMode ? 'Demo Player#EUW' : (summoner?.gameName ? `${summoner.gameName}#${summoner.tagLine || ''}` : summoner?.displayName || 'Summoner')}
                  </h3>
                  {selectedTitleName && (
                    <span className="inline-block text-[10px] font-semibold text-cyan-200 tracking-wider uppercase bg-cyan-500/15 px-2 py-0.5 rounded border border-cyan-400/30 mt-0.5">
                      {selectedTitleName}
                    </span>
                  )}
                </div>
              </div>

              {/* Status Message Bubble */}
              {statusMessage && !streamerMode && (
                <div className="p-2.5 rounded-xl bg-black/50 border border-white/[0.06] text-xs text-text-muted italic flex items-start gap-2">
                  <span className="text-primary font-sans text-base leading-none">“</span>
                  <span className="line-clamp-2">{statusMessage}</span>
                  <span className="text-primary font-sans text-base leading-none">”</span>
                </div>
              )}

              {/* Challenge Tokens Display (up to 3) */}
              <div className="pt-2 border-t border-white/[0.06]">
                <div className="flex items-center justify-between text-[10px] text-text-dim font-bold uppercase tracking-wider mb-1.5">
                  <span>Equipped Tokens</span>
                  <span>{selectedTokenIds.length} of 3</span>
                </div>
                <div className="flex items-center gap-2">
                  {[0, 1, 2].map((idx) => {
                    const tokenId = selectedTokenIds[idx];
                    const token = regalia?.tokens.find((t) => Number(t.id) === tokenId);
                    return (
                      <div
                        key={idx}
                        className={`flex-1 p-2 rounded-xl border flex items-center gap-1.5 min-w-0 ${
                          token
                            ? 'bg-primary/5 border-primary/30 text-primary'
                            : 'bg-white/[0.02] border-white/[0.05] text-text-dim'
                        }`}
                      >
                        <Shield className="w-3.5 h-3.5 shrink-0" />
                        <span className="text-[10px] font-bold truncate">
                          {token ? token.name : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </ContextPanel>
      </div>}

      {/* Confirmation Modal */}
      {confirmModal && (
        <ConfirmModal action={confirmModal} onClose={() => setConfirmModal(null)} />
      )}
    </div>
  );
}
