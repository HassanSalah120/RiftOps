import { useState, useEffect, useCallback, useMemo, useRef, type SyntheticEvent } from 'react';
import { fetchLCUSkins, fetchLCULoot, fetchLCUProfile } from '../api';
import { clearLeagueCatalogCache, loadChampionCatalog, loadSkinCatalog, type CatalogSkin } from '../lib/leagueCatalog';
import {
  Sparkles,
  RefreshCw,
  Search,
  Shield,
  Heart,
  X,
  Gem,
  LayoutGrid,
  List,
  Copy,
  Bookmark,
  Clock3,
  Check,
  SlidersHorizontal,
  RotateCcw,
  WifiOff,
} from 'lucide-react';
import GlassSelect from './GlassSelect';
import PageHeader from './PageHeader';
import ChampionCollectionPortrait from './ChampionCollectionPortrait';
import { DisabledHint, OfflineStandby, RefreshIndicator, SkeletonCard, StatePanel } from './StatePrimitives';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { buildChampionTotals, completeSkinInventory, skinShardIds, uniqueCollectionSkins, type CollectionSkin } from '../lib/collectionProgress';
import '../styles/collection.css';
import { useDialogFocus } from '../hooks/useDialogFocus';
import {
  type SkinView,
  getSkinArtSources,
  resolveChampionAlias,
  getCachedWorkingIndex,
  setCachedWorkingIndex,
  clearWorkingSourceCache,
} from '../lib/skinAssets';
import { errorMessage } from '../lib/errors';

type RawSkinRecord = { id: number; championId: number; [key: string]: unknown };

interface ShowcaseSkin extends CollectionSkin {
  assetChampionId: number;
  championAlias: string;
  skinNum: number;
  name: string;
  rarity: string;
  description: string;
  chromaCount: number;
  isLegacy: boolean;
  stillObtainable: unknown;
  disabled: boolean;
  isClassic: boolean;
}

const TIER_MAP: Record<string, { label: string; color: string; rank: number }> = {
  transcendent: { label: 'Transcendent', color: '#45d8c1', rank: 8 },
  exalted: { label: 'Exalted', color: '#e75c9d', rank: 7 },
  ultimate: { label: 'Ultimate', color: '#e9c46a', rank: 6 },
  mythic: { label: 'Mythic', color: '#b76ce2', rank: 5 },
  legendary: { label: 'Legendary', color: '#ef7652', rank: 4 },
  epic: { label: 'Epic', color: '#4dbce9', rank: 3 },
  rare: { label: 'Rare', color: '#4386ad', rank: 2 },
  standard: { label: 'Standard', color: '#8b9298', rank: 1 },
};

type SkinCategory = 'normal' | 'classic';
type SkinDensity = 'comfortable' | 'compact';
type SkinSort = 'rarity' | 'name';
type ChampionSort = 'completion' | 'least-owned' | 'owned' | 'total' | 'name';
type SkinStatusFilter = 'all' | 'owned' | 'missing' | 'zero-owned' | 'available' | 'shard' | 'rental' | 'wishlist' | 'unavailable';
type SmartFilter = 'all' | 'zero-skins' | 'near-complete' | 'missing-one' | 'rarest' | 'shard-candidates';
type ChampionFilter = 'all' | 'owned' | 'incomplete' | 'complete';

function readPreference<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

// LCU has returned a few different envelopes for the same inventory over
// time. Current clients usually return a flat skins-minimal array, while some
// versions return champions with a nested `skins` array. Normalize both here
// so ownership is read from the actual skin object rather than silently
// dropping every nested record.
function numberField(...values: unknown[]): number | null {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function booleanField(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || String(value).toLowerCase() === 'true';
}

function flattenSkinRecords(value: unknown, championHint: number | null = null, nestedSkin = false): RawSkinRecord[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => flattenSkinRecords(item, championHint, nestedSkin));
  }
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;
  const nestedChampion = obj.champion && typeof obj.champion === 'object' ? (obj.champion as Record<string, unknown>) : undefined;

  const explicitSkinId = numberField(obj.skinId, obj.championSkinId, obj.skinID, obj.championSkinID);
  const ownId = numberField(obj.id);
  const ownChampionId = numberField(
    obj.championId,
    obj.championID,
    obj.assetChampionId,
    nestedChampion?.id,
    nestedChampion?.championId,
  );
  const championId = ownChampionId ?? championHint;
  const id = explicitSkinId ?? ownId;
  const hasSkinIdentity = id !== null && championId !== null && (
    nestedSkin ||
    explicitSkinId !== null ||
    ownChampionId !== null ||
    obj.isBase !== undefined ||
    obj.ownership !== undefined
  );

  const records: RawSkinRecord[] = [];
  if (hasSkinIdentity) {
    records.push({ ...obj, id, championId });
  }

  const nestedKeys = ['skins', 'championSkins', 'skinList', 'items', 'data', 'champions'];
  const nestedKeySet = new Set(nestedKeys);
  let nestedRecords = 0;
  for (const key of nestedKeys) {
    const child = obj[key];
    if (!child || typeof child !== 'object') continue;
    const childRecords = flattenSkinRecords(
      child,
      numberField(obj.championId, obj.id) ?? championHint,
      key === 'skins' || key === 'championSkins' || nestedSkin,
    );
    nestedRecords += childRecords.length;
    records.push(...childRecords);
  }

  // Some LCU revisions key the response by champion id instead of returning
  // a named `champions`/`skins` property. Only recurse into map-like values if
  // this object was not already recognized as a record, avoiding ownership and
  // rental metadata being mistaken for skins.
  if (!hasSkinIdentity && nestedRecords === 0) {
    for (const [key, child] of Object.entries(obj)) {
      if (nestedKeySet.has(key) || !child || typeof child !== 'object') continue;
      const keyedChampion = numberField(key) ?? championHint;
      records.push(...flattenSkinRecords(child, keyedChampion, true));
    }
  }

  return records;
}

function skinOwnership(raw: Record<string, unknown>) {
  const ownership = raw.ownership;
  const ownershipObject = (ownership && typeof ownership === 'object' ? ownership : {}) as Record<string, unknown>;
  const rental = ownershipObject.rental;
  const rentalObject = (rental && typeof rental === 'object' ? rental : {}) as Record<string, unknown>;
  const rentalEnd = Number(rentalObject.endDate) || Date.parse(String(rentalObject.endDate || ''));
  const status = String(
    raw.ownershipType ?? raw.status ?? ownershipObject.ownershipType ?? ownershipObject.status ?? ownership ?? '',
  ).toUpperCase();
  const isRental = booleanField(raw.rental) || booleanField(raw.isRental) ||
    booleanField(raw.isRented) || booleanField(ownershipObject.rental) ||
    booleanField(rentalObject.rented) || booleanField(rentalObject.isRental) ||
    (rentalEnd > Date.now()) || status === 'RENTED' || status === 'RENTAL';
  const isOwned = !isRental && (
    booleanField(raw.owned) || booleanField(raw.isOwned) ||
    booleanField(ownershipObject.owned) || booleanField(ownershipObject.isOwned) ||
    status === 'OWNED' || status === 'SKIN_OWNED'
  );
  return { isOwned, isRental };
}

const SKIN_CACHE_PREFIX = 'riftops-skin-cache-v4:';

function skinCacheKeys(puuid: string) {
  const suffix = encodeURIComponent(puuid);
  return { data: `${SKIN_CACHE_PREFIX}${suffix}`, updated: `${SKIN_CACHE_PREFIX}${suffix}:updated`, shardsAvailable: `${SKIN_CACHE_PREFIX}${suffix}:shards-available` };
}

function skinKey(skin: Pick<ShowcaseSkin, 'id'>) {
  return String(skin.id);
}

function legacySkinKey(skin: Pick<ShowcaseSkin, 'championId' | 'skinNum'>) {
  return `${skin.championId}_${skin.skinNum}`;
}

function isSkinFavorite(favs: Set<string>, skin: Pick<ShowcaseSkin, 'id' | 'championId' | 'skinNum'>) {
  return favs.has(skinKey(skin)) || favs.has(legacySkinKey(skin));
}

function SkinCardArt({
  skin,
  viewMode,
  alt,
}: {
  skin: ShowcaseSkin;
  viewMode: SkinView;
  alt: string;
}) {
  const [stage, setStage] = useState(() => getCachedWorkingIndex(viewMode, skin.id));

  const sources = useMemo(() => {
    const raw = getSkinArtSources(skin, viewMode);
    return [...raw.filter((url) => url.startsWith('https://')), ...raw.filter((url) => !url.startsWith('https://'))];
  }, [skin, viewMode]);

  if (stage >= sources.length) {
    return <div className="skin-vault-card__art is-missing" />;
  }

  return (
    <img
      key={stage}
      className="skin-vault-card__art"
      src={sources[stage]}
      alt={alt}
      width="320"
      height="180"
      loading="lazy"
      onLoad={() => {
        setCachedWorkingIndex(viewMode, skin.id, stage);
      }}
      onError={() => {
        setStage((prev) => (prev < sources.length ? prev + 1 : prev));
      }}
    />
  );
}

export default function SkinShowcase({ remoteReadOnly = false }: { remoteReadOnly?: boolean }) {
  const { connected } = useLCUConnection();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, []);
  const [allSkins, setAllSkins] = useState<ShowcaseSkin[]>([]);
  const [search, setSearch] = useState(() => readPreference('riftops-skin-search', ''));
  const [tierFilter, setTierFilter] = useState<string>(() => readPreference('riftops-skin-tier', 'all'));
  const [championSort, setChampionSort] = useState<ChampionSort>(() => readPreference('riftops-collection-champion-sort', 'name'));
  const [skinCategory, setSkinCategory] = useState<SkinCategory>(() => readPreference('riftops-skin-category', 'normal'));
  const [shardsOnly, setShardsOnly] = useState(() => readPreference('riftops-skin-shards-only', false));
  const [selectedChampId, setSelectedChampId] = useState<number | null>(null);
  const [favsOnly, setFavsOnly] = useState(() => readPreference('riftops-skin-favs-only', false));
  const [statusFilter, setStatusFilter] = useState<SkinStatusFilter>(() => readPreference('riftops-skin-status', 'all'));
  const [smartFilter, setSmartFilter] = useState<SmartFilter>(() => readPreference('riftops-skin-smart-filter', 'all'));
  const [championFilter, setChampionFilter] = useState<ChampionFilter>('all');
  const [shardsAvailable, setShardsAvailable] = useState(false);
  const [viewMode, setViewMode] = useState<SkinView>(() => readPreference('riftops-skin-view', 'grid'));
  const [density, setDensity] = useState<SkinDensity>(() => readPreference('riftops-skin-density', 'comfortable'));
  const [skinSort, setSkinSort] = useState<SkinSort>(() => readPreference('riftops-skin-item-sort', 'rarity'));
  const [previewSkin, setPreviewSkin] = useState<ShowcaseSkin | null>(null);
  const [copyStatus, setCopyStatus] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [ownedDelta, setOwnedDelta] = useState<number | null>(null);
  const [usingCachedCatalog, setUsingCachedCatalog] = useState(false);
  const previousOwnedRef = useRef<number | null>(null);
  const warmedFromCacheRef = useRef(false);
  const previewDialogRef = useDialogFocus<HTMLDivElement>(previewSkin !== null, () => setPreviewSkin(null));
  const [favs, setFavs] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('riftops-skin-favs');
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });
  const [wishlist, setWishlist] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem('riftops-skin-wishlist');
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });

  useEffect(() => {
    localStorage.setItem('riftops-skin-search', JSON.stringify(search));
    localStorage.setItem('riftops-skin-tier', JSON.stringify(tierFilter));
    localStorage.setItem('riftops-collection-champion-sort', JSON.stringify(championSort));
    localStorage.setItem('riftops-skin-category', JSON.stringify(skinCategory));
    localStorage.setItem('riftops-skin-shards-only', JSON.stringify(shardsOnly));
    localStorage.setItem('riftops-skin-favs-only', JSON.stringify(favsOnly));
    localStorage.setItem('riftops-skin-status', JSON.stringify(statusFilter));
    localStorage.setItem('riftops-skin-smart-filter', JSON.stringify(smartFilter));
    localStorage.setItem('riftops-skin-view', JSON.stringify(viewMode));
    localStorage.setItem('riftops-skin-density', JSON.stringify(density));
    localStorage.setItem('riftops-skin-item-sort', JSON.stringify(skinSort));
  }, [search, tierFilter, championSort, skinCategory, shardsOnly, favsOnly, statusFilter, smartFilter, viewMode, density, skinSort]);

  const toggleFav = (skinOrId: string | ShowcaseSkin) => {
    setFavs((prev) => {
      const next = new Set(prev);
      const primaryId = typeof skinOrId === 'string' ? skinOrId : skinKey(skinOrId);
      const aliases = typeof skinOrId === 'string' ? [skinOrId] : [skinKey(skinOrId), legacySkinKey(skinOrId)];
      if (aliases.some((id) => next.has(id))) aliases.forEach((id) => next.delete(id));
      else next.add(primaryId);
      localStorage.setItem('riftops-skin-favs', JSON.stringify([...next]));
      return next;
    });
  };

  const toggleWishlist = (skin: ShowcaseSkin) => {
    const id = skinKey(skin);
    setWishlist((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem('riftops-skin-wishlist', JSON.stringify([...next]));
      return next;
    });
  };

  const loadData = useCallback(async (force = false) => {
    clearWorkingSourceCache();
    let cached: ShowcaseSkin[] = [];
    let cacheKeys: ReturnType<typeof skinCacheKeys> | null = null;
    if (force || !warmedFromCacheRef.current) setLoading(true);
    setError(null);
    try {
      // Cache by PUUID so a signed-out/switching account can never display
      // another account's ownership state while the LCU is reconnecting.
      const profile = await fetchLCUProfile(force).catch(() => null);
      const puuid = String(profile?.summoner?.puuid || '').trim();
      if (puuid) {
        cacheKeys = skinCacheKeys(puuid);
        cached = readPreference<ShowcaseSkin[]>(cacheKeys.data, []);
        if (!warmedFromCacheRef.current && cached.length > 0) {
          warmedFromCacheRef.current = true;
          setAllSkins(cached);
          setUsingCachedCatalog(true);
          setShardsAvailable(readPreference(cacheKeys.shardsAvailable, false));
          const cachedAt = readPreference<string | null>(cacheKeys.updated, null);
          setLastUpdated(cachedAt ? new Date(cachedAt) : null);
          setLoading(false);
        }
      }
      if (!connected) {
        setError(null);
        setLoading(false);
        return;
      }
      const [ownedRaw, lootResult, skinCatalog, championCatalog] = await Promise.all([
        fetchLCUSkins(force),
        remoteReadOnly ? Promise.resolve({ data: [], available: false }) : fetchLCULoot(force).then((data) => ({ data, available: Array.isArray(data) })).catch(() => ({ data: [], available: false })),
        loadSkinCatalog(),
        loadChampionCatalog(),
      ]);

      setShardsAvailable(lootResult.available);
      const shardSkinIds = skinShardIds(lootResult.data);

      const skinDbMap = new Map<number, CatalogSkin>(Object.values(skinCatalog).map((skin) => [skin.id, skin]));
      if (skinDbMap.size === 0) {
        clearLeagueCatalogCache();
        throw new Error('Skin catalogue unavailable. Refresh to load complete champion collections.');
      }

      const champNames = new Map<number, string>();
      const champAliases = new Map<number, string>();
      Object.values(championCatalog).forEach((champion) => {
        const championId = numberField(champion.key);
        if (championId !== null) {
          champNames.set(championId, champion.name);
          if (champion.id) champAliases.set(championId, String(champion.id));
        }
      });

      const ownedArr = flattenSkinRecords(ownedRaw);
      if (ownedArr.length === 0 && !(puuid && Array.isArray(ownedRaw) && ownedRaw.length === 0)) {
        throw new Error('League returned no skin records. Open League and refresh the collection.');
      }

      const parsedSkins: ShowcaseSkin[] = [];

      completeSkinInventory(ownedArr, Object.values(skinCatalog)).forEach((rawSkin) => {
        const s = rawSkin as Record<string, unknown>;
        const sourceChampionId = numberField(s.championId, s.assetChampionId);
        const skinId = numberField(s.id, s.skinId, s.championSkinId);
        if (sourceChampionId === null || skinId === null) return;
        const skinNum = skinId % 1000;
        if (s.isBase === true || skinNum === 0) return; // skip base skin

        const { isOwned, isRental } = skinOwnership(s);
        const hasShard = !isOwned && shardSkinIds.has(skinId);
        const dbEntry: Partial<CatalogSkin> & { alias?: string; blurb?: string } = skinDbMap.get(skinId) || {};
        const skinName = String(s.name || dbEntry.name || `Skin #${skinNum}`);
        const isClassic = /^classic(?:\s|$)/i.test(skinName) || (sourceChampionId >= 60000 && skinId >= 60000000);
        const cId = isClassic && sourceChampionId >= 60000 ? sourceChampionId - 60000 : sourceChampionId;
        const cName = champNames.get(cId) || dbEntry.championName || `Champion ${cId}`;
        const championAlias = resolveChampionAlias(cName, cId, champAliases.get(cId) || dbEntry.alias || dbEntry.championAlias);
        const rawRarity = String(dbEntry.rarity || s.rarity || '').replace(/^k/i, '').toLowerCase();
        const isLegacy = !!(dbEntry.isLegacy ?? s.isLegacy);
        const stillObtainable = dbEntry.stillObtainable ?? s.stillObtainable;
        const unavailable = !!(s.disabled || dbEntry.disabled || isLegacy || stillObtainable === false);
        const chromaCount = Array.isArray(dbEntry.chromas)
          ? dbEntry.chromas.length
          : Array.isArray(s.chromas)
          ? s.chromas.length
          : Number(dbEntry.chromaCount ?? s.chromaCount ?? 0);

        const skinObj: ShowcaseSkin = {
          id: skinId,
          championId: cId,
          assetChampionId: sourceChampionId,
          championName: cName,
          championAlias,
          skinNum,
          name: skinName,
          owned: isOwned,
          shard: hasShard,
          rental: isRental,
          rarity: rawRarity || 'standard',
          description: String(dbEntry.description || dbEntry.blurb || s.description || ''),
          chromaCount: Number.isFinite(chromaCount) ? chromaCount : 0,
          isLegacy,
          stillObtainable,
          unavailable,
          disabled: !!(s.disabled || dbEntry.disabled),
          isClassic,
        };

        parsedSkins.push(skinObj);
      });

      if (parsedSkins.length === 0) {
        throw new Error('League returned no usable skin records. Refresh after the client reaches the home screen.');
      }

      const ownedCount = uniqueCollectionSkins(parsedSkins).filter((skin) => skin.owned).length;
      setOwnedDelta(previousOwnedRef.current == null ? null : ownedCount - previousOwnedRef.current);
      previousOwnedRef.current = ownedCount;
      setLastUpdated(new Date());
      setUsingCachedCatalog(false);
      setAllSkins(parsedSkins);
      try {
        if (cacheKeys) {
          localStorage.setItem(cacheKeys.data, JSON.stringify(parsedSkins));
          localStorage.setItem(cacheKeys.updated, new Date().toISOString());
          localStorage.setItem(cacheKeys.shardsAvailable, JSON.stringify(lootResult.available));
        }
      } catch {
        // A full localStorage quota should not make the LCU refresh fail.
      }
    } catch (err) {
      if (cached.length > 0) {
        setAllSkins(cached);
        setUsingCachedCatalog(true);
        setShardsAvailable(cacheKeys ? readPreference(cacheKeys.shardsAvailable, false) : false);
        const cachedAt = cacheKeys ? readPreference<string | null>(cacheKeys.updated, null) : null;
        setLastUpdated(cachedAt ? new Date(cachedAt) : null);
        setError(null);
      } else {
        setError(errorMessage(err, 'Failed to load skin collection — launch League first.'));
      }
    } finally {
      setLoading(false);
    }
  }, [connected, remoteReadOnly]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const uniqueSkins = useMemo(() => uniqueCollectionSkins(allSkins), [allSkins]);
  const normalSkins = useMemo(() => uniqueSkins.filter((skin) => !skin.isClassic), [uniqueSkins]);
  const classicSkins = useMemo(() => uniqueSkins.filter((skin) => skin.isClassic), [uniqueSkins]);
  const categorySkins = useMemo(
    () => (skinCategory === 'classic' ? classicSkins : normalSkins),
    [skinCategory, classicSkins, normalSkins],
  );
  const categoryChamps = useMemo(() => buildChampionTotals(categorySkins), [categorySkins]);
  const champById = useMemo(() => new Map(categoryChamps.map((champ) => [champ.id, champ])), [categoryChamps]);

  // Totals use distinct skins and always describe the whole selected category.
  const totalOwned = categorySkins.filter((s) => s.owned).length;
  const totalShards = categorySkins.filter((s) => s.shard).length;
  const totalUnavailable = categorySkins.filter((s) => s.unavailable).length;
  const activeFilterCount = [
    search.trim().length > 0,
    tierFilter !== 'all',
    statusFilter !== 'all',
    smartFilter !== 'all',
    shardsOnly,
    favsOnly,
    championFilter !== 'all',
  ].filter(Boolean).length;

  const clearFilters = () => {
    setSearch('');
    setTierFilter('all');
    setStatusFilter('all');
    setSmartFilter('all');
    setShardsOnly(false);
    setFavsOnly(false);
    setSelectedChampId(null);
    setChampionFilter('all');
  };

  const chooseStatus = (next: SkinStatusFilter) => {
    setStatusFilter(next);
    setShardsOnly(false);
  };

  const toggleStatus = (next: SkinStatusFilter) => {
    chooseStatus(statusFilter === next && !shardsOnly ? 'all' : next);
  };

  const visibleSkins = useMemo(() => {
    const query = search.trim().toLowerCase();
    const rarityRank = (skin: ShowcaseSkin) => (TIER_MAP[skin.rarity] || TIER_MAP.standard).rank;

    return categorySkins.filter((skin) => {
      const champ = champById.get(skin.championId);
      const matchesQuery = !query ||
        skin.championName.toLowerCase().includes(query) ||
        skin.name.toLowerCase().includes(query);
      if (!matchesQuery) return false;
      if (tierFilter !== 'all' && !skin.rarity.includes(tierFilter)) return false;
      if (shardsOnly && !skin.shard) return false;
      if (favsOnly && !isSkinFavorite(favs, skin)) return false;
      if (statusFilter === 'owned' && !skin.owned) return false;
      if (statusFilter === 'missing' && (skin.owned || skin.rental || skin.shard)) return false;
      if (statusFilter === 'zero-owned' && (!champ || champ.owned > 0)) return false;
      if (statusFilter === 'available' && skin.unavailable) return false;
      if (statusFilter === 'shard' && !skin.shard) return false;
      if (statusFilter === 'rental' && !skin.rental) return false;
      if (statusFilter === 'wishlist' && !wishlist.has(skinKey(skin))) return false;
      if (statusFilter === 'unavailable' && !skin.unavailable) return false;
      if (smartFilter === 'zero-skins' && (!champ || champ.owned > 0)) return false;
      if (smartFilter === 'rarest' && rarityRank(skin) < TIER_MAP.legendary.rank) return false;
      if (smartFilter === 'shard-candidates' && !skin.shard) return false;
      if (smartFilter === 'near-complete' && (!champ || champ.owned >= champ.total || champ.owned / champ.total < 0.75)) return false;
      if (smartFilter === 'missing-one' && (!champ || champ.total - champ.owned !== 1)) return false;
      return true;
    });
  }, [categorySkins, champById, search, tierFilter, shardsOnly, favsOnly, favs, statusFilter, wishlist, smartFilter]);

  // Filtered champions grid. Portraits retain full totals, while their panel obeys
  // the active skin-level filters.
  const visibleChampionIds = new Set(visibleSkins.map((skin) => skin.championId));
  const filteredChamps = categoryChamps.filter((champ) => visibleChampionIds.has(champ.id) && (
    championFilter === 'all' ||
    (championFilter === 'owned' && champ.owned > 0) ||
    (championFilter === 'incomplete' && champ.owned < champ.total) ||
    (championFilter === 'complete' && champ.total > 0 && champ.owned === champ.total)
  ));

  // Start alphabetically; optional progress sorts keep stable name tie-breaks.
  const sortedChamps = [...filteredChamps].sort((a, b) => {
    const completion = (champ: typeof a) => champ.total > 0 ? champ.owned / champ.total : 0;
    if (championSort === 'least-owned') {
      return a.owned - b.owned || completion(a) - completion(b) || b.total - a.total || a.name.localeCompare(b.name);
    }
    if (championSort === 'completion') {
      return completion(b) - completion(a) || b.owned - a.owned || b.total - a.total || a.name.localeCompare(b.name);
    }
    if (championSort === 'owned') {
      return b.owned - a.owned || completion(b) - completion(a) || a.name.localeCompare(b.name);
    }
    if (championSort === 'total') {
      return b.total - a.total || b.owned - a.owned || a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name);
  });

  const displayedChamps = sortedChamps;
  const selectedChampion = selectedChampId === null ? null : champById.get(selectedChampId);
  useEffect(() => {
    if (selectedChampId === null) return;
    document.getElementById('collection-detail-title')?.focus();
    document.getElementById('collection-champion-skins')?.scrollIntoView({ block: 'nearest' });
  }, [selectedChampId]);
  const closeChampion = () => {
    const id = selectedChampId;
    setSelectedChampId(null);
    requestAnimationFrame(() => document.getElementById(`collection-champion-${id}`)?.focus());
  };
  const visibleSkinsByChampion = useMemo(() => {
    const rarityRank = (skin: ShowcaseSkin) => (TIER_MAP[skin.rarity] || TIER_MAP.standard).rank;
    const sorted = [...visibleSkins].sort((a, b) => {
      if (skinSort === 'rarity') return rarityRank(b) - rarityRank(a) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
    const groups = new Map<number, ShowcaseSkin[]>();
    sorted.forEach((skin) => groups.set(skin.championId, [...(groups.get(skin.championId) || []), skin]));
    return groups;
  }, [skinSort, visibleSkins]);
  const tierOptions = Object.entries(TIER_MAP).filter(([tier]) => categorySkins.some((skin) => skin.rarity === tier));


  const renderSkinCard = (skin: ShowcaseSkin) => {
    const isFav = isSkinFavorite(favs, skin);
    const isWishlisted = wishlist.has(skinKey(skin));
    const tier = TIER_MAP[skin.rarity] || TIER_MAP.standard;
    const status = skin.owned ? 'Owned' : skin.rental ? 'Rental' : skin.shard ? 'Shard ready' : skin.unavailable ? 'Legacy' : 'Missing';

    return (
      <article
        key={skin.id}
        className={`skin-vault-card ${skin.owned ? 'is-owned' : skin.rental ? 'is-rental' : skin.shard ? 'is-shard' : 'is-missing'} ${skin.unavailable ? 'is-unavailable' : ''}`}
      >
        <button type="button" className="collection-skin-preview" aria-label={`Preview ${skin.name}, ${status}`} onClick={() => setPreviewSkin(skin)} />
        <div className="skin-vault-card__media">
          <SkinCardArt
            key={`${viewMode}-${skin.id}`}
            skin={skin}
            viewMode={viewMode}
            alt={skin.name}
          />
          <div className="skin-vault-card__wash" />
        </div>
        <div className="skin-vault-card__body">
          <div className="skin-vault-card__header">
            <div className="skin-vault-card__badges">
              <span style={{ '--tier-color': tier.color } as React.CSSProperties}><i />{tier.label}</span>
              <em className={`is-${status.toLowerCase().replaceAll(' ', '-')}`}>{status}</em>
              {skin.shard && <em className="is-shard-tag">◆ Shard</em>}
            </div>
            <div className="skin-vault-card__tools">
              <button
                type="button"
                className={isWishlisted ? 'is-selected' : ''}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleWishlist(skin);
                }}
                aria-label={isWishlisted ? `Remove ${skin.name} from wishlist` : `Add ${skin.name} to wishlist`}
                title={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
              >
                <Bookmark className={isWishlisted ? 'fill-current text-cyan-300' : ''} />
              </button>
              <button
                type="button"
                className={isFav ? 'is-favorite' : ''}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleFav(skin);
                }}
                aria-label={isFav ? `Remove ${skin.name} from favorites` : `Add ${skin.name} to favorites`}
                title={isFav ? 'Remove from favorites' : 'Add to favorites'}
              >
                <Heart className={isFav ? 'fill-current text-rose-400' : ''} />
              </button>
            </div>
          </div>
          <div className="skin-vault-card__copy">
            <strong>{skin.name}</strong>
            <small>{skin.chromaCount > 0 ? `${skin.chromaCount} chroma${skin.chromaCount === 1 ? '' : 's'}` : skin.isLegacy ? 'Legacy cosmetic' : 'League cosmetic'}</small>
          </div>
        </div>
      </article>
    );
  };

  const completeChampions = categoryChamps.filter((champ) => champ.total > 0 && champ.owned === champ.total).length;
  return (
    <div className="page-content page-content--skins collection-page" aria-busy={loading}>
      <PageHeader icon={Sparkles} eyebrow="COLLECTION" title="Collection" description="Your champions. Your skins. Your collection."
        meta={loading && allSkins.length === 0 ? <span className="page-header__badge">Loading collection</span> : !connected && allSkins.length === 0 ? <span className="page-header__badge">League offline</span> : error && allSkins.length === 0 ? <span className="page-header__badge">Collection unavailable</span> : <span className="collection-totals"><b>{categoryChamps.length}</b> champions <span>·</span> <b>{totalOwned}</b> skins <span>·</span> <b>{completeChampions}</b> complete</span>}
        actions={<>{lastUpdated && <span className="page-header__updated"><Clock3 /> {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}<button type="button" onClick={() => void loadData(true)} disabled={loading} aria-busy={loading} className="page-header__icon-action" aria-label="Refresh skin collection"><RefreshCw className={loading ? 'animate-spin' : ''} /></button></>}
      />
      {allSkins.length > 0 && loading && (
        <RefreshIndicator refreshing label="Refreshing collection & shard inventory…" />
      )}
      {usingCachedCatalog && <p className="collection-notice" role="status">Showing this account's saved collection. Refresh when League reconnects.</p>}
      {ownedDelta !== null && ownedDelta !== 0 && <p className="collection-notice" role="status">{ownedDelta > 0 ? '+' : ''}{ownedDelta} owned skins since the previous refresh.</p>}
      {allSkins.length > 0 && !error && <>
        <div className="collection-toolbar">
          <label className="collection-search"><Search aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search champions or skins…" aria-label="Search champions or skins" />{search && <button type="button" onClick={() => setSearch('')} aria-label="Clear collection search"><X /></button>}</label>
          <div className="collection-tabs" role="group" aria-label="Champion collection filter">
            {(['all', 'owned', 'incomplete', 'complete'] as ChampionFilter[]).map((filter) => <button type="button" key={filter} onClick={() => setChampionFilter(filter)} aria-pressed={championFilter === filter}>{filter[0].toUpperCase() + filter.slice(1)}</button>)}
          </div>
          <GlassSelect
            value={championSort}
            onChange={(val) => setChampionSort(val as ChampionSort)}
            ariaLabel="Sort champions"
            searchable={false}
            minMenuWidth={185}
            className="w-[148px]"
            options={[
              { value: 'name', label: 'Name A–Z', icon: <Sparkles className="w-3.5 h-3.5 text-cyan-300" /> },
              { value: 'completion', label: 'Most complete', icon: <Check className="w-3.5 h-3.5 text-emerald-400" /> },
              { value: 'least-owned', label: 'Least owned', icon: <Clock3 className="w-3.5 h-3.5 text-[#9ba6b8]" /> },
              { value: 'owned', label: 'Most owned', icon: <Shield className="w-3.5 h-3.5 text-cyan-300" /> },
              { value: 'total', label: 'Most skins', icon: <Gem className="w-3.5 h-3.5 text-cyan-200" /> },
            ]}
          />
        </div>
        <details className="collection-advanced"><summary><SlidersHorizontal aria-hidden="true" /> More filters{activeFilterCount > 0 && <span>{activeFilterCount} active</span>}</summary><div className="collection-advanced__body">
          <div className="skin-vault-filter-group">
            <span>Skin card size</span>
            <GlassSelect
              ariaLabel="Skin card size"
              value={density}
              onChange={(val) => setDensity(val as SkinDensity)}
              searchable={false}
              options={[
                { value: 'comfortable', label: 'Comfortable', icon: <LayoutGrid className="w-3.5 h-3.5 text-cyan-300" /> },
                { value: 'compact', label: 'Compact', icon: <List className="w-3.5 h-3.5 text-[#9ba6b8]" /> },
              ]}
            />
          </div>
          <div className="skin-vault-filter-group">
            <span>Skin status</span>
            <GlassSelect
              ariaLabel="Skin status"
              value={statusFilter}
              onChange={(val) => chooseStatus(val as SkinStatusFilter)}
              searchable={false}
              minMenuWidth={240}
              options={[
                { value: 'all', label: 'All skins' },
                { value: 'owned', label: 'Owned skins', icon: <Check className="w-3.5 h-3.5 text-emerald-400" /> },
                { value: 'missing', label: 'Missing without shards' },
                { value: 'zero-owned', label: 'Champions with no owned skins' },
                { value: 'available', label: 'Available in store' },
                { value: 'shard', label: 'Shard available', icon: <Gem className="w-3.5 h-3.5 text-emerald-400" /> },
                { value: 'rental', label: 'Temporary rentals' },
                { value: 'wishlist', label: 'Wishlisted', icon: <Bookmark className="w-3.5 h-3.5 text-cyan-300" /> },
                { value: 'unavailable', label: 'Legacy / unavailable' },
              ]}
            />
          </div>

          <div className="skin-vault-filter-group">
            <span>Collection</span>
            <div className="skin-vault-filters__collection-toggle">
              {(['normal', 'classic'] as SkinCategory[]).map((category) => {
                const skins = category === 'classic' ? classicSkins : normalSkins;
                const owned = skins.filter((skin) => skin.owned).length;
                return (
                  <button
                    type="button"
                    key={category}
                    aria-pressed={skinCategory === category}
                    className={skinCategory === category ? 'is-selected' : ''}
                    onClick={() => {
                      setSkinCategory(category);
                      setSelectedChampId(null);
                    }}
                  >
                    <span>{category === 'classic' ? 'Classic' : 'Normal'}</span>
                    <small>{owned}/{skins.length}</small>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="skin-vault-filter-group">
            <span>Focus</span>
            <GlassSelect
              ariaLabel="Collection focus"
              value={smartFilter}
              onChange={(val) => setSmartFilter(val as SmartFilter)}
              searchable={false}
              minMenuWidth={220}
              options={[
                { value: 'all', label: 'Every collection' },
                { value: 'zero-skins', label: 'No skins owned (0 skins)' },
                { value: 'near-complete', label: 'Near complete (75%+)' },
                { value: 'missing-one', label: 'Missing one skin' },
                { value: 'rarest', label: 'Rare skins (Legendary+)', icon: <Gem className="w-3.5 h-3.5 text-cyan-300" /> },
                { value: 'shard-candidates', label: 'Shard candidates', icon: <Sparkles className="w-3.5 h-3.5 text-emerald-400" /> },
              ]}
            />
          </div>

          <div className="skin-vault-filter-group">
            <span>Tier</span>
            <GlassSelect
              ariaLabel="Skin tier"
              menuTitle="Skin rarity breakdown"
              active={tierFilter !== 'all'}
              layout="grid"
              columns={2}
              value={tierFilter}
              onChange={setTierFilter}
              searchable={false}
              minMenuWidth={330}
              options={[
                {
                  value: 'all',
                  label: 'Every tier',
                  description: `${totalOwned} owned across all rarities`,
                  badge: `${totalOwned}/${categorySkins.length}`,
                  accentColor: '#22d3ee',
                  meter: categorySkins.length > 0 ? totalOwned / categorySkins.length : 0,
                  spanFull: true,
                  icon: <Gem className="w-3.5 h-3.5 text-cyan-300" />,
                },
                ...tierOptions.map(([tier, info]) => {
                  const skins = categorySkins.filter((skin) => skin.rarity === tier);
                  const owned = skins.filter((skin) => skin.owned).length;
                  const rarityAccent =
                    tier === 'kMythic' || tier === 'kTranscendent'
                      ? '#c084fc'
                      : tier === 'kUltimate'
                        ? '#67e8f9'
                        : tier === 'kLegendary'
                          ? '#f43f5e'
                          : tier === 'kEpic'
                            ? '#38bdf8'
                            : '#94a3b8';
                  return {
                    value: tier,
                    label: info.label,
                    badge: `${owned}/${skins.length}`,
                    accentColor: rarityAccent,
                    meter: skins.length > 0 ? owned / skins.length : 0,
                    icon: <Gem className="w-3.5 h-3.5" style={{ color: rarityAccent }} />,
                  };
                }),
              ]}
            />
          </div>

          <div className="skin-vault-filter-group">
            <span>Quick Toggles</span>
            <div className="skin-vault-filter-chips">
              <button
                type="button"
                className={`skin-vault-filter-chip ${statusFilter === 'shard' || shardsOnly ? 'is-selected' : ''}`}
                onClick={() => toggleStatus('shard')}
                aria-pressed={statusFilter === 'shard' || shardsOnly}
                disabled={!shardsAvailable}
                title={!shardsAvailable ? (remoteReadOnly ? 'Shard inventory is desktop-only' : 'Refresh when League Client is ready to load shards') : undefined}
              >
                <Gem className="w-3 h-3 text-emerald-400" />
                <span>Shards</span>
                <small>{totalShards}</small>
              </button>
              <button
                type="button"
                className={`skin-vault-filter-chip ${favsOnly ? 'is-selected' : ''}`}
                onClick={() => setFavsOnly((value) => !value)} aria-pressed={favsOnly}
              >
                <Heart className={`w-3 h-3 ${favsOnly ? 'fill-current text-rose-400' : 'text-rose-400'}`} />
                <span>Favorites</span>
                <small>{favs.size}</small>
              </button>
              <button
                type="button"
                className={`skin-vault-filter-chip ${statusFilter === 'wishlist' ? 'is-selected' : ''}`}
                onClick={() => toggleStatus('wishlist')}
              >
                <Bookmark className={`w-3 h-3 ${statusFilter === 'wishlist' ? 'fill-current text-cyan-300' : 'text-cyan-300'}`} />
                <span>Wishlist</span>
                <small>{wishlist.size}</small>
              </button>
              <button
                type="button"
                className={`skin-vault-filter-chip ${statusFilter === 'unavailable' ? 'is-selected' : ''}`}
                onClick={() => toggleStatus('unavailable')}
              >
                <span>Legacy</span>
                <small>{totalUnavailable}</small>
              </button>
            </div>
          </div>


        </div></details>
        {activeFilterCount > 0 && <div className="collection-filter-summary"><span>{filteredChamps.length} champions match your filters</span><button type="button" onClick={clearFilters}><RotateCcw aria-hidden="true" /> Clear filters</button></div>}
        {!shardsAvailable && <DisabledHint className="mb-2" reason={remoteReadOnly ? 'Shard inventory is available on the desktop app.' : 'Shard inventory unavailable. Owned skins are shown; refresh to check your shards.'} />}
        <div className="collection-legend" aria-label="Collection ring colors"><span><i className="is-owned" />Owned skins</span><span><i className="is-shard" />Shards to unlock</span><span><i className="is-missing" />Missing skins</span><small>Shards do not count as owned skins.</small></div>
        {selectedChampion && <section className="collection-detail" id="collection-champion-skins" aria-labelledby="collection-detail-title">
          <header><div><h2 id="collection-detail-title" tabIndex={-1}>{selectedChampion.name} skins</h2><p>{selectedChampion.owned} / {selectedChampion.total} owned{selectedChampion.shards > 0 ? ` · ${selectedChampion.shards} shards to unlock` : ''}</p></div><div className="collection-detail__actions"><GlassSelect ariaLabel="Sort skins" value={skinSort} onChange={(val) => setSkinSort(val as SkinSort)} searchable={false} className="w-[152px]" options={[{ value: 'rarity', label: 'Highest tier' }, { value: 'name', label: 'Name A–Z' }]} /><button type="button" onClick={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')} aria-label={viewMode === 'grid' ? 'Show skins in a list' : 'Show skins in a grid'}>{viewMode === 'grid' ? <List /> : <LayoutGrid />}</button><button type="button" onClick={closeChampion} aria-label="Close champion skins"><X /></button></div></header>
          <div className="collection-detail__body">{(visibleSkinsByChampion.get(selectedChampion.id) || []).length > 0 ? <div className={`skin-vault-cards is-${viewMode} is-${density}`}>{(visibleSkinsByChampion.get(selectedChampion.id) || []).map(renderSkinCard)}</div> : (
            <StatePanel
              compact
              kind="no-results"
              icon={Search}
              title="No skins match your filters"
              description={`No skins for ${selectedChampion.name} match the active search or status filter.`}
              action={<button type="button" className="btn-secondary text-xs" onClick={clearFilters}>Reset filters</button>}
            />
          )}</div>
        </section>}
        <div className="collection-champion-grid" aria-label="Champion skin collections">
          {displayedChamps.map((champion) => <ChampionCollectionPortrait key={champion.id} champion={champion} shardsKnown={shardsAvailable} selected={selectedChampId === champion.id} onSelect={() => selectedChampId === champion.id ? closeChampion() : setSelectedChampId(champion.id)} />)}
        </div>
        {displayedChamps.length === 0 && (
          <StatePanel
            kind={activeFilterCount > 0 ? 'no-results' : 'empty'}
            icon={Search}
            title={activeFilterCount > 0 ? 'No champions match these filters' : 'No skin collection loaded yet'}
            description={activeFilterCount > 0 ? 'Try another search or reset your active filters.' : 'Connect League Client and refresh to read your skins.'}
            action={
              activeFilterCount > 0
                ? <button type="button" className="btn-secondary" onClick={clearFilters}>Reset filters</button>
                : <button type="button" className="btn-secondary" onClick={() => void loadData(true)}>Refresh</button>
            }
          />
        )}
      </>}
      {loading && allSkins.length === 0 && (
        <div className="ro-skeleton-grid mt-2" role="status" aria-busy="true" aria-label="Loading skin collection">
          {Array.from({ length: 8 }).map((_, index) => <SkeletonCard key={index} rows={2} />)}
        </div>
      )}
      {!connected && !loading && allSkins.length === 0 && (
        <OfflineStandby
          icon={WifiOff}
          title="Connect League to browse your skin library"
          description="Sign in through Riot Client to load your owned skins, shard candidates, and champion completion rings."
          primaryAction={
            <button type="button" className="btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('riftops:navigate', { detail: 'play' }))}>
              Open Play &amp; Queue
            </button>
          }
          secondaryAction={
            <button type="button" className="btn-secondary" onClick={() => void loadData(true)}>
              <RefreshCw /> Refresh
            </button>
          }
          highlights={[
            { icon: Sparkles, title: 'Owned & Missing Matrix', detail: 'Track champion completion percentages and filter unowned skins cleanly.' },
            { icon: Gem, title: 'Loot Shard Radar', detail: 'Spot unlockable skin shards right inside every champion collection.' },
            { icon: Bookmark, title: 'Rarity Tiers & Wishlist', detail: 'Organize favorites, wishlisted skins, legacy vaults, and Mythic releases.' },
          ]}
        />
      )}
      {connected && error && !loading && allSkins.length === 0 && (
        <StatePanel
          kind="error"
          icon={Shield}
          title="Collection unavailable"
          description={error}
          action={<button type="button" className="btn-secondary" onClick={() => void loadData(true)}><RefreshCw />Retry connection</button>}
        />
      )}

      {/* Fullsplash Modal Preview */}
      {previewSkin && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-6 animate-fadeIn" onClick={() => setPreviewSkin(null)}>
          <div ref={previewDialogRef} tabIndex={-1} className="skin-vault-preview relative max-w-5xl w-full max-h-[92vh] overflow-y-auto bg-base rounded-2xl border border-primary/30 shadow-2xl space-y-4 p-4" role="dialog" aria-modal="true" aria-label={`${previewSkin.name} preview`} onClick={(event) => event.stopPropagation()}>
            <button
              onClick={() => setPreviewSkin(null)}
              className="absolute top-3 right-3 p-2 rounded-xl bg-black/60 text-white hover:bg-black/90 transition z-20 cursor-pointer"
              aria-label="Close skin preview"
            >
              <X className="w-5 h-5" />
            </button>

            <img
              key={previewSkin.id}
              src={`https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${resolveChampionAlias(previewSkin.championName, previewSkin.championId, previewSkin.championAlias)}_${previewSkin.skinNum || 0}.jpg`}
              alt={previewSkin.name}
              width="1280"
              height="720"
              className="w-full h-96 object-cover rounded-xl border border-white/10"
              onError={(e: SyntheticEvent<HTMLImageElement>) => {
                const lcuSrc = `/lol-game-data/assets/v1/champion-splashes/${previewSkin.assetChampionId || previewSkin.championId}/${previewSkin.id}.jpg`;
                if (!e.currentTarget.dataset.fallbackTried) {
                  e.currentTarget.dataset.fallbackTried = '1';
                  e.currentTarget.src = lcuSrc;
                }
              }}
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-2.5">
                <p className="text-[9px] uppercase font-black tracking-wider text-text-dim">Status</p>
                <p className="text-xs font-black text-white mt-1">{previewSkin.owned ? 'Owned' : previewSkin.rental ? 'Rental' : previewSkin.shard ? 'Shard available' : 'Not owned'}</p>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-2.5">
                <p className="text-[9px] uppercase font-black tracking-wider text-text-dim">Rarity</p>
                <p className="text-xs font-black text-white mt-1">{(TIER_MAP[previewSkin.rarity] || TIER_MAP.standard).label}</p>
              </div>
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-2.5">
                <p className="text-[9px] uppercase font-black tracking-wider text-text-dim">Chromas</p>
                <p className="text-xs font-black text-white mt-1">{previewSkin.chromaCount || 0}</p>
              </div>
            </div>

            {(previewSkin.description || previewSkin.isLegacy || previewSkin.unavailable) && (
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3 space-y-1">
                <p className="text-[9px] uppercase font-black tracking-wider text-text-dim">Collection notes</p>
                {previewSkin.description && <p className="text-xs text-text-muted leading-relaxed">{previewSkin.description}</p>}
                {(previewSkin.isLegacy || previewSkin.unavailable) && <p className="text-[10px] text-cyan-300 font-bold">Legacy or currently unavailable in the store.</p>}
              </div>
            )}

            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-white">{previewSkin.name}</h3>
                <p className="text-xs text-text-muted font-bold">{previewSkin.championName} · Skin #{previewSkin.skinNum}</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button
                  onClick={() => toggleFav(previewSkin)}
                  className="px-3 py-2 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold text-xs flex items-center gap-2 cursor-pointer"
                >
                  <Heart className={`w-4 h-4 ${isSkinFavorite(favs, previewSkin) ? 'fill-rose-400' : ''}`} />
                  <span>{isSkinFavorite(favs, previewSkin) ? 'Favorited' : 'Add favorite'}</span>
                </button>
                <button
                  onClick={() => toggleWishlist(previewSkin)}
                  className="px-3 py-2 rounded-xl bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 font-bold text-xs flex items-center gap-2 cursor-pointer"
                >
                  <Bookmark className={`w-4 h-4 ${wishlist.has(skinKey(previewSkin)) ? 'fill-cyan-300' : ''}`} />
                  <span>{wishlist.has(skinKey(previewSkin)) ? 'Wishlisted' : 'Wishlist'}</span>
                </button>
                <button
                  onClick={() => {
                    try {
                      void navigator.clipboard?.writeText(String(previewSkin.id)).then(() => {
                        setCopyStatus(true);
                        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
                        copyTimerRef.current = window.setTimeout(() => setCopyStatus(false), 1400);
                      });
                    } catch { /* Clipboard permission optional. */ }
                  }}
                  className="px-3 py-2 rounded-xl bg-white/[0.04] text-text-muted border border-white/[0.08] font-bold text-xs flex items-center gap-2 cursor-pointer hover:text-white"
                >
                  {copyStatus ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                  <span>{copyStatus ? 'Copied' : 'Copy ID'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
