import { runReviewedOperation } from '../lib/reviewedOperation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckSquare, Clock3, Gem, Hammer, KeyRound, Loader2, PackageOpen, RefreshCw, Sparkles, Trash2, WifiOff, XCircle } from 'lucide-react';
import { craftLCULootRecipe, fetchLCULoot, fetchLCULootRecipes, fetchLCUWallet, peekCachedJSON, previewLootOperation, type LootOperationItem } from '../api';
import { recipeActionLabel } from '../lib/lootActions';
import { loadLeagueCatalog, resolveLootDisplay, type CatalogSkin, type ChampionCatalog } from '../lib/leagueCatalog';
import type { ConfirmAction } from '../types';
import ConfirmModal from '../components/ConfirmModal';
import ReviewOperationModal, { type ReviewOperationData } from '../components/ReviewOperationModal';
import { ActionFeedback, ContextPanel, EmptyState, type FeedbackState, StatusBadge, WorkspaceSection } from '../components/DesignPrimitives';
import { OfflineStandby, RefreshIndicator, SkeletonKpiStrip, SkeletonRowList, StateBanner, StatePanel } from '../components/StatePrimitives';
import PageHeader from '../components/PageHeader';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { errorMessage, friendlyErrorMessage } from '../lib/errors';
import { resolveUIState } from '../lib/uiState';

type LootItem = {
  lootId: string;
  itemDesc?: string;
  localizedName?: string;
  count?: number;
  type?: string;
  rarity?: string;
  asset?: string;
  upgradeEssenceValue?: number;
};

type Recipe = {
  recipeName?: string;
  name?: string;
  contextMenuText?: string;
  type?: string;
  outputs?: unknown[];
};

type ActivityEntry = { id: string; name: string; delta: number; time: string };
type LootCategoryFilter = 'all' | 'skins' | 'champions' | 'capsules' | 'tokens';

function classifyLootCategory(item: LootItem): Exclude<LootCategoryFilter, 'all'> {
  const typeUpper = String(item.type || '').toUpperCase();
  const idUpper = String(item.lootId || '').toUpperCase();
  if (typeUpper.includes('SKIN') || idUpper.startsWith('CHAMPION_SKIN')) return 'skins';
  if (typeUpper === 'CHAMPION' || typeUpper.includes('CHAMPION_TOKEN') || idUpper.startsWith('CHAMPION_RENTAL') || idUpper.startsWith('CHAMPION_')) return 'champions';
  if (typeUpper.includes('CHEST') || typeUpper.includes('CAPSULE') || idUpper.includes('CHEST') || idUpper.includes('CAPSULE') || idUpper.includes('ORB') || idUpper.includes('BUNDLE')) return 'capsules';
  return 'tokens';
}

const RESOURCE_DEFS = [
  {
    key: 'blue',
    label: 'Blue essence',
    match: (id: string) => id === 'CURRENCY_champion',
    fallback: 'BE',
    color: '#22d3ee',
    icon: '/league/blue-essence.svg',
  },
  {
    key: 'orange',
    label: 'Orange essence',
    match: (id: string) => id === 'CURRENCY_cosmetic',
    fallback: 'OE',
    color: '#fb923c',
    icon: '/league/orange-essence.png',
  },
  {
    key: 'rp',
    label: 'Riot Points',
    match: (id: string) => id === 'CURRENCY_RP',
    fallback: 'RP',
    color: '#d8be76',
    icon: '/league/riot-points.svg',
  },
  {
    key: 'mythic',
    label: 'Mythic essence',
    match: (id: string) => id === 'CURRENCY_mythic',
    fallback: 'ME',
    color: '#c084fc',
    icon: '/league/mythic-essence.svg',
  },
  {
    key: 'keys',
    label: 'Hextech keys',
    match: (id: string) => id === 'MATERIAL_key',
    fallback: 'KEY',
    color: '#d5b768',
    icon: '',
  },
  {
    key: 'tokens',
    label: 'Event tokens',
    match: (id: string) => /token|event/i.test(id),
    fallback: 'EV',
    color: '#57cbb0',
    icon: '',
  },
] as const;

function itemName(item: LootItem, skins: Record<string, CatalogSkin> = {}, champions: ChampionCatalog = {}): string {
  return resolveLootDisplay(item, skins, champions).label;
}

function GameAsset({
  item,
  fallback,
  icon,
  skinArt,
  championId,
  eager = false,
}: {
  item?: LootItem;
  fallback: string;
  icon?: string;
  skinArt?: CatalogSkin;
  championId?: number;
  eager?: boolean;
}) {
  const ddragonSkinTile = skinArt?.championAlias
    ? `https://ddragon.leagueoflegends.com/cdn/img/champion/loading/${encodeURIComponent(skinArt.championAlias)}_${skinArt.skinNum}.jpg`
    : '';
  const skinChampFallback = skinArt?.championId
    ? `/lol-game-data/assets/v1/champion-icons/${encodeURIComponent(String(skinArt.championId))}.png`
    : '';
  const championIcon = championId ? `/lol-game-data/assets/v1/champion-icons/${encodeURIComponent(String(championId))}.png` : '';
  const candidates = [ddragonSkinTile, skinChampFallback, championIcon, icon || ''].filter(Boolean);

  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [item?.lootId, skinArt?.id, championId, icon]);

  if (!candidates[index]) {
    const lootId = String(item?.lootId || '');
    if (fallback === 'KEY' || /key/i.test(lootId)) {
      return (
        <span className="loot-resource__fallback loot-resource__fallback--icon flex items-center justify-center text-cyan-300">
          <KeyRound className="w-4 h-4" />
        </span>
      );
    }
    if (fallback === 'EV' || /token|event/i.test(lootId)) {
      return (
        <span className="loot-resource__fallback loot-resource__fallback--icon flex items-center justify-center text-cyan-300">
          <Sparkles className="w-4 h-4" />
        </span>
      );
    }
    if (/chest/i.test(lootId) || /chest/i.test(String(item?.type || ''))) {
      return (
        <span className="loot-resource__fallback loot-resource__fallback--icon flex items-center justify-center text-cyan-300/85">
          <PackageOpen className="w-4 h-4" />
        </span>
      );
    }
    if (fallback === 'LOOT') {
      return (
        <span className="loot-resource__fallback loot-resource__fallback--icon flex items-center justify-center text-cyan-300" title={skinArt?.name || (item ? itemName(item) : 'Material')}>
          <Gem className="w-4 h-4" />
        </span>
      );
    }
    return <span className="loot-resource__fallback">{fallback}</span>;
  }
  const localBg = skinChampFallback || championIcon;
  return (
    <span className="relative block w-full h-full bg-white/[0.045]">
      {localBg && candidates[index] !== localBg && (
        <img
          src={localBg}
          alt=""
          width="52"
          height="52"
          loading="eager"
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover opacity-80"
        />
      )}
      <img
        src={candidates[index]}
        alt=""
        width="52"
        height="52"
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        className="relative w-full h-full object-cover"
        onError={() => setIndex((current) => current + 1)}
      />
    </span>
  );
}

export default function LootDashboard() {
  const { connected } = useLCUConnection();
  const [loot, setLoot] = useState<LootItem[]>(() => {
    const cached = peekCachedJSON<unknown>('/api/lcu/loot');
    return cached && Array.isArray(cached.value) ? (cached.value as LootItem[]) : [];
  });
  const [skinCatalog, setSkinCatalog] = useState<Record<string, CatalogSkin>>({});
  const [championCatalog, setChampionCatalog] = useState<ChampionCatalog>({});
  const [skinArtByLootId, setSkinArtByLootId] = useState<Record<string, CatalogSkin>>({});
  const [championByLootId, setChampionByLootId] = useState<Record<string, number>>({});
  const [wallet, setWallet] = useState<Record<string, number>>(() => {
    const cached = peekCachedJSON<Record<string, number>>('/api/lcu/wallet');
    return cached?.value ?? {};
  });
  const [walletUnavailable, setWalletUnavailable] = useState(false);
  const [loading, setLoading] = useState(() => !peekCachedJSON('/api/lcu/loot'));
  const [error, setError] = useState('');
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [materialSearch, setMaterialSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<LootCategoryFilter>('all');
  const [selectedLootId, setSelectedLootId] = useState('');
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [recipesLoading, setRecipesLoading] = useState(false);
  const [crafting, setCrafting] = useState('');
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [batchItems, setBatchItems] = useState<LootOperationItem[]>([]);
  const [pendingReview, setPendingReview] = useState<ReviewOperationData | null>(null);

  const loadLoot = useCallback(async (force = false) => {
    setLoading(true);
    setError('');
    try {
      const [body, walletBody, catalog] = await Promise.all([
        fetchLCULoot(force),
        fetchLCUWallet(force).then((value) => { setWalletUnavailable(false); return value; }).catch(() => { setWalletUnavailable(true); return {}; }),
        loadLeagueCatalog(),
      ]);
      const items = (Array.isArray(body) ? body : []) as LootItem[];
      const skins = catalog.skins;
      const champions = catalog.champions;
      setLoot(items);
      setSkinCatalog(skins);
      setChampionCatalog(champions);
      const nextSkins: Record<string, CatalogSkin> = {};
      const nextChamps: Record<string, number> = {};
      for (const item of items) {
        const display = resolveLootDisplay(item, skins, champions);
        if (display.skin) nextSkins[item.lootId] = display.skin;
        if (display.championId) nextChamps[item.lootId] = display.championId;
      }
      setSkinArtByLootId(nextSkins);
      setChampionByLootId(nextChamps);
      setWallet(walletBody);
      const nextCounts = Object.fromEntries(items.map((item) => [item.lootId, Number(item.count) || 0]));
      try {
        const previous = JSON.parse(localStorage.getItem('riftops.loot.snapshot') || '{}') as Record<string, number>;
        const changes = items.map((item) => ({ id: item.lootId, name: itemName(item, skins, champions), delta: (Number(item.count) || 0) - (previous[item.lootId] || 0), time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })).filter((entry) => Object.keys(previous).length > 0 && entry.delta !== 0).slice(0, 8);
        if (changes.length) setActivity((current) => [...changes, ...current].slice(0, 8));
        localStorage.setItem('riftops.loot.snapshot', JSON.stringify(nextCounts));
      } catch { /* Local inventory history is optional. */ }
    } catch (reason) {
      setError(friendlyErrorMessage(reason, 'Loot inventory is unavailable. Launch League and try again.').message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadLoot(); }, [loadLoot]);

  useEffect(() => {
    let active = true;
    setRecipes([]);
    if (!selectedLootId) { setRecipesLoading(false); setFeedback(null); return; }
    setRecipesLoading(true);
    setFeedback({ tone: 'working', message: 'Reading live recipes from League…' });
    fetchLCULootRecipes(selectedLootId)
      .then((next) => {
        if (!active) return;
        setRecipes(next);
        setFeedback(next.length ? { tone: 'info', message: `${next.length} League recipe${next.length === 1 ? '' : 's'} available for this material.` } : { tone: 'info', message: 'League does not expose a recipe for this material right now.' });
      })
      .catch((reason) => { if (active) { setRecipes([]); setFeedback({ tone: 'error', message: errorMessage(reason, 'Recipes are unavailable for this item.') }); } })
      .finally(() => { if (active) setRecipesLoading(false); });
    return () => { active = false; };
  }, [selectedLootId]);

  const resources = RESOURCE_DEFS.map((definition) => {
    const items = loot.filter((item) => definition.match(item.lootId || ''));
    const inventoryValue = items.reduce((sum, item) => sum + (Number(item.count) || 0), 0);
    const walletValue = definition.key === 'blue' ? wallet.ip ?? wallet.blueEssence ?? wallet.blue_essence : definition.key === 'rp' ? wallet.rp ?? wallet.RP : undefined;
    return { ...definition, item: items[0], value: typeof walletValue === 'number' ? walletValue : walletUnavailable && ['blue', 'rp'].includes(definition.key) && !items.length ? null : inventoryValue };
  });
  const craftableItems = useMemo(() => loot.filter((item) => (Number(item.count) || 0) > 0 && item.type !== 'CURRENCY').sort((a, b) => itemName(a, skinCatalog, championCatalog).localeCompare(itemName(b, skinCatalog, championCatalog))), [loot, skinCatalog, championCatalog]);
  const selectedItem = craftableItems.find((item) => item.lootId === selectedLootId);
  const orange = resources.find((resource) => resource.key === 'orange')?.value || 0;
  const affordableUpgrades = loot.filter((item) => Number(item.upgradeEssenceValue) > 0 && Number(item.upgradeEssenceValue) <= orange).length;

  const runCraft = async (recipe: Recipe) => {
    if (!recipe.recipeName) return;
    setCrafting(recipe.recipeName);
    setFeedback({ tone: 'working', message: 'League is crafting the selected recipe…' });
    try {
      await craftLCULootRecipe(recipe.recipeName, [selectedLootId], 1);
      setFeedback({ tone: 'success', message: 'Craft complete. The wallet and inventory are refreshed.' });
      await loadLoot();
      setRecipes(await fetchLCULootRecipes(selectedLootId));
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'League rejected the crafting action.') });
    } finally {
      setCrafting('');
    }
  };

  const addToBatch = (recipe: Recipe, label: string) => {
    if (!recipe.recipeName || !selectedLootId) return;
    const key = `${selectedLootId}:${recipe.recipeName}`;
    setBatchItems((current) => {
      if (current.some((item) => `${item.lootId}:${item.recipeName}` === key)) return current;
      if (current.length >= 20) {
        setFeedback({ tone: 'info', message: 'Batch limit of 20 recipes reached. Review or remove queued items before adding more.' });
        return current;
      }
      return [...current, { lootId: selectedLootId, recipeName: recipe.recipeName!, lootIds: [selectedLootId], repeat: 1, label }];
    });
  };

  const executeBatch = async () => {
    if (!batchItems.length) return;
    setCrafting('batch');
    try {
      const preview = await previewLootOperation(batchItems);
      const targetLabels = (preview.lootItems || []).map((item) => `${item.label || item.recipeName} ×${item.repeat}`);
      setPendingReview({
        previewId: preview.id,
        kind: 'loot_batch',
        title: `Review ${batchItems.length} Loot Recipes`,
        description: `Confirm processing ${batchItems.length} recipe action(s) directly through the League Client.`,
        confirmation: preview.confirmation,
        targetCount: batchItems.length,
        targetLabels,
        danger: false,
      });
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'Failed to prepare bulk crafting preview.') });
      setCrafting('');
    }
  };

  const confirmBatch = async (previewId: string, confirmationText: string) => {
    try {
      setFeedback({ tone: 'working', message: 'Crafting the reviewed recipes. Waiting for League…' });
      const status = await runReviewedOperation(previewId, confirmationText);
      if (status.state !== 'complete') throw new Error(`Crafting ${status.state}. Review the inventory before starting another operation.`);
      const failures = status.results.filter((item) => item.status !== 'succeeded').length;
      setFeedback({ tone: failures ? 'error' : 'success', message: `${status.completed}/${status.total} recipes processed${failures ? ` · ${failures} need review` : ''}.` });
      if (!failures) setBatchItems([]);
      setPendingReview(null);
      await loadLoot();
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'Bulk crafting failed.') });
      throw reason;
    } finally {
      setCrafting('');
    }
  };

  const hasData = loot.length > 0 || Object.keys(wallet).length > 0;
  const categoryCounts = useMemo(() => {
    const counts = { all: craftableItems.length, skins: 0, champions: 0, capsules: 0, tokens: 0 };
    for (const item of craftableItems) {
      counts[classifyLootCategory(item)] += 1;
    }
    return counts;
  }, [craftableItems]);

  const uiState = resolveUIState({
    hasData,
    loading,
    error,
    offline: !connected,
    hasActiveFilters: Boolean(materialSearch.trim()) || categoryFilter !== 'all',
    totalCount: craftableItems.length,
  });

  const filteredMaterials = craftableItems.filter((item) => {
    if (categoryFilter !== 'all' && classifyLootCategory(item) !== categoryFilter) return false;
    return itemName(item, skinCatalog, championCatalog).toLowerCase().includes(materialSearch.toLowerCase());
  });

  const lootFilterTabs: Array<{ id: LootCategoryFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: categoryCounts.all },
    { id: 'skins', label: 'Skin Shards', count: categoryCounts.skins },
    { id: 'champions', label: 'Champion Shards', count: categoryCounts.champions },
    { id: 'capsules', label: 'Capsules & Orbs', count: categoryCounts.capsules },
    { id: 'tokens', label: 'Tokens', count: categoryCounts.tokens },
  ];

  return (
    <div className="loot-workshop" aria-busy={loading || Boolean(crafting)}>
      {confirmAction && <ConfirmModal action={confirmAction} onClose={() => setConfirmAction(null)} />}
      <ReviewOperationModal operation={pendingReview} onClose={() => { setPendingReview(null); setCrafting(''); }} onConfirm={confirmBatch} />
      <PageHeader variant="workspace" icon={Gem} eyebrow="HEXTECH INVENTORY" title="Loot workshop" description="Check your balances, disenchant shards, and craft upgrades." meta={<StatusBadge tone={connected ? 'live' : 'neutral'} pulse={connected}>{connected ? 'Live inventory' : 'League offline'}</StatusBadge>} actions={<button type="button" className="page-header__button" onClick={() => void loadLoot(true)} disabled={loading} aria-busy={loading}><RefreshCw className={loading ? 'animate-spin' : ''} />Refresh inventory</button>} />

      {uiState.primary === 'offline' && (
        <OfflineStandby
          icon={WifiOff}
          title="Connect League to inspect Hextech Loot"
          description="Launch League Client and sign in to view live Blue Essence, Orange Essence, Mythic Essence, and craftable shards."
          primaryAction={
            <button type="button" className="btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('riftops:navigate', { detail: 'play' }))}>
              Open Play &amp; Queue
            </button>
          }
          secondaryAction={
            <button type="button" className="btn-secondary" onClick={() => void loadLoot(true)}>
              <RefreshCw /> Retry
            </button>
          }
          highlights={[
            { icon: Gem, title: 'Live Currency Wallet', detail: 'Monitor BE, RP, Orange Essence, Mythic Essence, keys, and tokens.' },
            { icon: Sparkles, title: 'Shard Upgrading', detail: 'Spot instant skin upgrades and preview recipe costs cleanly.' },
            { icon: Hammer, title: 'Batch Disenchant Bench', detail: 'Select shards and review exact essence yields before crafting.' },
          ]}
        />
      )}

      {uiState.primary === 'loading' && (
        <div className="space-y-4" role="status" aria-busy="true" aria-label="Loading loot workshop">
          <SkeletonKpiStrip count={4} />
          <SkeletonRowList count={5} />
        </div>
      )}

      {uiState.primary === 'error' && (
        <StatePanel
          kind="error"
          icon={XCircle}
          title="Inventory unavailable"
          description={error}
          action={<button type="button" className="btn-secondary" onClick={() => void loadLoot(true)}><RefreshCw />Retry</button>}
        />
      )}

      {(uiState.primary === 'empty' || uiState.primary === 'no-results') && (
        <StatePanel
          kind="empty"
          icon={Gem}
          title="No loot to show"
          description="Your materials and balances will appear here when League returns inventory data."
          action={<button type="button" className="btn-secondary" onClick={() => void loadLoot(true)}><RefreshCw /> Refresh</button>}
        />
      )}

      {uiState.primary === 'ready' && <>
        {(uiState.isRefreshing || uiState.partialError || uiState.isOfflineStale) && (
          <RefreshIndicator
            refreshing={uiState.isRefreshing}
            label="Refreshing inventory & wallet…"
            error={uiState.partialError || (uiState.isOfflineStale ? 'Showing cached inventory while League Client is offline.' : null)}
            onRetry={() => void loadLoot(true)}
          />
        )}

        {/* Compact Currency Strip matching Home's Wallet & Loot density */}
        <section className="ro-panel px-4 py-3 space-y-2.5" aria-label="Spendable balances">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-400">Spendable balances</span>
            <span className="text-[11px] text-slate-400 tabular-nums">
              {craftableItems.length} materials · <strong className="text-cyan-300 font-semibold">{affordableUpgrades}</strong> craftable upgrades ready
            </span>
          </div>
          {walletUnavailable && <StateBanner kind="partial-error" compact message="Wallet balances unavailable. Inventory items remain usable." actionLabel="Retry" onAction={() => void loadLoot(true)} />}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {resources.map((resource) => {
              const tintMap: Record<string, { bg: string; text: string }> = {
                blue: { bg: 'from-sky-500/[0.14] to-sky-950/[0.05]', text: 'text-sky-300' },
                orange: { bg: 'from-orange-500/[0.14] to-amber-950/[0.05]', text: 'text-amber-300' },
                rp: { bg: 'from-[#c8aa6e]/[0.18] to-[#5e481e]/[0.05]', text: 'text-[#f0d28b]' },
                mythic: { bg: 'from-violet-500/[0.17] to-purple-950/[0.05]', text: 'text-violet-300' },
                keys: { bg: 'from-[#b8a378]/[0.12] to-white/[0.02]', text: 'text-[#e2d1a8]' },
                tokens: { bg: 'from-emerald-500/[0.14] to-teal-950/[0.05]', text: 'text-emerald-300' },
              };
              const style = tintMap[resource.key] || { bg: 'from-white/[0.05] to-white/[0.02]', text: 'text-slate-50' };
              return (
                <div
                  key={resource.key}
                  className={`px-3 py-2.5 rounded-xl bg-gradient-to-br ${style.bg} flex items-center gap-2.5 min-w-0`}
                >
                  <span className="w-6 h-6 shrink-0 grid place-items-center">
                    <GameAsset item={resource.item} fallback={resource.fallback} icon={resource.icon} eager />
                  </span>
                  <div className="min-w-0">
                    <strong className={`block text-[13px] font-bold tabular-nums truncate ${style.text}`}>
                      {resource.value === null ? '—' : resource.value.toLocaleString()}
                    </strong>
                    <span className="block text-[11px] text-slate-300/80 truncate">{resource.label}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="loot-workshop__flow">
          <WorkspaceSection eyebrow="SELECT" title="Choose a material" description="Filter by shard category or search by champion and skin name." className="loot-forge">
            {/* Category Filter Pills with Live Counts */}
            <div className="flex flex-wrap items-center gap-1.5 mb-2.5" role="group" aria-label="Filter loot category">
              {lootFilterTabs.map((tab) => {
                const active = categoryFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-cyan-500/20 border-cyan-400/50 text-slate-50'
                        : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="px-1.5 py-0.2 rounded-full bg-white/[0.07] text-[11px] tabular-nums text-slate-300">
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <label className="loot-search"><span>Find a material</span><input value={materialSearch} onChange={(event) => setMaterialSearch(event.target.value)} placeholder="Search shards, tokens, capsules…" /></label>
            {filteredMaterials.length === 0 ? <EmptyState icon={PackageOpen} title={materialSearch || categoryFilter !== 'all' ? 'No matching materials' : 'No craftable materials'} description={materialSearch || categoryFilter !== 'all' ? 'Try another filter or clear search to see your materials.' : 'Loot shards, tokens, and capsules will appear here when League reports them.'} action={materialSearch || categoryFilter !== 'all' ? <button type="button" className="btn-secondary" onClick={() => { setMaterialSearch(''); setCategoryFilter('all'); }}>Reset filters</button> : undefined} /> : <div className="loot-material-list">{filteredMaterials.map((item) => {
              const selected = item.lootId === selectedLootId;
              const display = resolveLootDisplay(item, skinCatalog, championCatalog);
              return <button type="button" key={item.lootId} className={selected ? 'is-selected' : ''} disabled={crafting !== ''} onClick={() => setSelectedLootId(item.lootId)} aria-pressed={selected}><span><GameAsset item={item} skinArt={skinArtByLootId[item.lootId]} championId={championByLootId[item.lootId]} fallback="LOOT" eager /></span><div><strong>{display.label}</strong><small>{display.detail}</small></div><b>×{Number(item.count) || 0}</b></button>;
            })}</div>}
          </WorkspaceSection>

          <ContextPanel eyebrow="CRAFTING BENCH" title={selectedItem ? itemName(selectedItem, skinCatalog, championCatalog) : 'Crafting summary'} description={selectedItem ? 'Available actions come directly from the signed-in League Client.' : 'Select any shard, orb, or token to inspect disenchant and upgrade recipes.'} footer={<ActionFeedback state={feedback} />}>
            {!selectedItem && (
              <div className="space-y-3">
                <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 grid place-items-center text-cyan-300 shrink-0">
                      <Hammer className="w-4.5 h-4.5" />
                    </span>
                    <div className="min-w-0">
                      <strong className="block text-sm font-semibold text-slate-50">Ready for Crafting</strong>
                      <span className="block text-xs text-slate-400">Select a material from the left to unlock live League recipes.</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.07]">
                      <span className="text-[11px] text-slate-400 block uppercase font-semibold">Craftable Upgrades</span>
                      <strong className="text-sm font-bold text-emerald-300 tabular-nums">{affordableUpgrades}</strong>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.07]">
                      <span className="text-[11px] text-slate-400 block uppercase font-semibold">Total Materials</span>
                      <strong className="text-sm font-bold text-slate-50 tabular-nums">{craftableItems.length}</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {categoryCounts.skins > 0 && (
                      <button type="button" onClick={() => setCategoryFilter('skins')} className="ro-btn-ghost h-7 px-2.5 text-[11px] cursor-pointer">
                        Skin Shards ({categoryCounts.skins})
                      </button>
                    )}
                    {categoryCounts.champions > 0 && (
                      <button type="button" onClick={() => setCategoryFilter('champions')} className="ro-btn-ghost h-7 px-2.5 text-[11px] cursor-pointer">
                        Champion Shards ({categoryCounts.champions})
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 px-1">
                  Tip: Click <strong className="text-slate-200">Add to review</strong> on any recipe to queue multiple shards into a safe sequential batch.
                </p>
              </div>
            )}
            {selectedItem && recipesLoading && <ActionFeedback state={{ tone: 'working', message: 'Reading live recipes…' }} />}
            {selectedItem && !recipesLoading && recipes.length === 0 && <EmptyState icon={Gem} title="No recipe available" description="This material cannot be crafted through the current League inventory state." />}
            {recipes.map((recipe, index) => {
              const label = recipe.contextMenuText || recipe.name || recipe.type || recipe.recipeName || `Recipe ${index + 1}`;
              const actionLabel = recipeActionLabel(recipe);
              const queued = batchItems.some((item) => item.lootId === selectedLootId && item.recipeName === recipe.recipeName);
              return <article className="loot-recipe" key={recipe.recipeName || `${label}-${index}`}><div><strong>{label}</strong><span>{recipe.type || 'League crafting recipe'} · {(recipe.outputs || []).length || 1} output</span></div><div className="loot-recipe__actions"><button type="button" className="btn-secondary" disabled={!recipe.recipeName || crafting !== '' || queued} onClick={() => addToBatch(recipe, label)}><CheckSquare />{queued ? 'Queued' : 'Add to review'}</button><button type="button" disabled={!recipe.recipeName || crafting !== ''} onClick={() => setConfirmAction({ open: true, title: `${actionLabel} ${label}?`, message: 'League will consume the recipe inputs immediately. This inventory action cannot be undone.', actionLabel: `${actionLabel} item`, danger: false, onConfirm: () => { setConfirmAction(null); void runCraft(recipe); } })}>{crafting === recipe.recipeName ? <Loader2 className="animate-spin" /> : <Hammer />}{actionLabel}</button></div></article>;
            })}
          </ContextPanel>
        </div>

        {batchItems.length > 0 && <WorkspaceSection eyebrow="REVIEWED BATCH" title={`${batchItems.length} queued recipe${batchItems.length === 1 ? '' : 's'}`} description="RiftOps revalidates every recipe and inventory item immediately before crafting, runs sequentially, and never retries an ambiguous result."><div className="loot-batch-list">{batchItems.map((item) => <div key={`${item.lootId}:${item.recipeName}`}><span><strong>{item.label || item.recipeName}</strong><small>{item.lootId} · repeat {item.repeat}</small></span><button type="button" aria-label={`Remove ${item.label || item.recipeName} from review`} className="btn-danger" onClick={() => setBatchItems((current) => current.filter((entry) => entry !== item))} disabled={crafting !== ''}><Trash2 /></button></div>)}</div><button type="button" className="btn-primary" onClick={() => void executeBatch()} disabled={crafting !== ''}>{crafting === 'batch' ? <Loader2 className="animate-spin" /> : <Hammer />}Preview & craft selected</button></WorkspaceSection>}

        <details className="workflow-disclosure"><summary><span><Clock3 /><strong>Recent inventory changes</strong><small>Changes detected on this device</small></span></summary><div><WorkspaceSection eyebrow="LOCAL LEDGER" title="Recent inventory changes" description="Changes detected between refreshes on this device." className="loot-activity">
          {activity.length === 0 ? <EmptyState icon={Clock3} title="No changes recorded" description="Refresh after a craft or reward to record the difference here." /> : <div className="loot-activity__list">{activity.map((entry, index) => <div key={`${entry.id}-${entry.time}-${index}`}><span className={entry.delta > 0 ? 'is-positive' : 'is-negative'}>{entry.delta > 0 ? '+' : ''}{entry.delta}</span><strong>{entry.name}</strong><time>{entry.time}</time></div>)}</div>}
        </WorkspaceSection></div></details>
      </>}
    </div>
  );
}
