import { fetchGameDataJSON } from '../api/client.ts';
import type { DDChampion } from '../api/ddragon.ts';
import { getSkinArtSources, resolveChampionAlias, type SkinView } from './skinAssets.ts';

export type ChampionCatalog = Record<string, DDChampion>;

export interface CatalogSkin {
  id: number;
  championId: number;
  assetChampionId: number;
  name: string;
  championName: string;
  championAlias: string;
  skinNum: number;
  rarity?: string;
  description?: string;
  chromaCount?: number;
  chromas?: unknown[];
  isLegacy?: boolean;
  stillObtainable?: boolean;
  disabled?: boolean;
  assetPaths: string[];
}

export interface LeagueCatalog {
  champions: ChampionCatalog;
  skins: Record<string, CatalogSkin>;
}

export interface RewardDisplay {
  label: string;
  detail: string;
  iconSources: string[];
  skin?: CatalogSkin;
}

let championCatalogPromise: Promise<ChampionCatalog> | null = null;
let skinCatalogPromise: Promise<Record<string, CatalogSkin>> | null = null;

function text(value: unknown, fallback = ''): string {
  const result = String(value ?? '').trim();
  return result || fallback;
}

function numberField(...values: unknown[]): number | null {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function safeAssetPath(value: unknown): string {
  const path = text(value).replaceAll('\\', '/');
  return path.startsWith('/lol-game-data/assets/') && !path.includes('..') ? path : '';
}

function summaryRows(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'));
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'));
}

function championFromSummary(row: Record<string, unknown>): DDChampion | null {
  const key = text(row.id ?? row.key ?? row.championId);
  if (!key) return null;
  const name = text(row.name ?? row.alias, `Champion ${key}`);
  return {
    id: text(row.alias ?? row.id ?? name),
    key,
    name,
    title: text(row.title),
    blurb: '',
    tags: [],
    image: { full: '', sprite: '', group: 'champion' },
  };
}

function mergeChampionSources(ddragon: unknown, summary: unknown): ChampionCatalog {
  const catalog: ChampionCatalog = {};
  const add = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const champion = raw as Partial<DDChampion>;
    const id = text(champion.key);
    if (!id || !champion.name) return;
    catalog[id] = {
      id: text(champion.id, champion.name),
      key: id,
      name: text(champion.name, `Champion ${id}`),
      title: text(champion.title),
      blurb: text(champion.blurb),
      tags: Array.isArray(champion.tags) ? champion.tags.map(String) : [],
      image: champion.image || { full: '', sprite: '', group: 'champion' },
    };
  };

  if (ddragon && typeof ddragon === 'object') {
    const data = (ddragon as { data?: unknown }).data;
    summaryRows(data).forEach(add);
  }
  summaryRows(summary).forEach((row) => {
    const champion = championFromSummary(row);
    if (champion && !catalog[champion.key]) add(champion);
  });
  return catalog;
}

export function championName(id: unknown, catalog: ChampionCatalog): string {
  const key = text(id);
  return catalog[key]?.name || (key ? `Champion ${key}` : 'Unknown champion');
}

export function championAlias(id: unknown, catalog: ChampionCatalog): string {
  const key = text(id);
  const champion = catalog[key];
  return resolveChampionAlias(champion?.name, numberField(key), champion?.id);
}

export function championIconSources(id: unknown, catalog: ChampionCatalog, version = ''): string[] {
  const key = text(id);
  if (!key) return [];
  const champion = catalog[key];
  const sources = [`/lol-game-data/assets/v1/champion-icons/${encodeURIComponent(key)}.png`];
  if (version && champion?.id) sources.push(`https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(version)}/img/champion/${encodeURIComponent(champion.id)}.png`);
  return sources;
}

function flattenSkinCatalog(value: unknown, championHint: number | null = null): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.flatMap((entry) => flattenSkinCatalog(entry, championHint));
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  const champion = record.champion && typeof record.champion === 'object' ? record.champion as Record<string, unknown> : {};
  const explicitChampId = numberField(record.championId, record.championID, record.assetChampionId, champion.id);
  const id = numberField(record.id, record.skinId, record.championSkinId, record.skinID, record.championSkinID);
  const championId = explicitChampId ?? (championHint !== null && championHint !== id ? championHint : null);
  const entries: Array<Record<string, unknown>> = [];
  if (id !== null) entries.push({ ...record, id, championId: championId ?? undefined });
  for (const key of ['skins', 'championSkins', 'skinList', 'items', 'data', 'champions']) {
    const child = record[key];
    if (child && typeof child === 'object') entries.push(...flattenSkinCatalog(child, numberField(record.championId, record.id) ?? championHint));
  }
  if (!entries.length && id === null) {
    for (const [key, child] of Object.entries(record)) {
      if (['skins', 'championSkins', 'skinList', 'items', 'data', 'champions'].includes(key)) continue;
      if (!child || typeof child !== 'object') continue;
      const numericKey = numberField(key);
      const childRec = child as Record<string, unknown>;
      const childOwnId = numberField(childRec.id, childRec.skinId, childRec.championSkinId);
      const nextHint = numericKey !== null && numericKey !== childOwnId && numericKey < 2000 ? numericKey : championHint;
      entries.push(...flattenSkinCatalog(child, nextHint));
    }
  }
  return entries;
}

export function normalizeSkinCatalog(raw: unknown, champions: ChampionCatalog): Record<string, CatalogSkin> {
  const catalog: Record<string, CatalogSkin> = {};
  for (const row of flattenSkinCatalog(raw)) {
    const id = numberField(row.id, row.skinId, row.championSkinId);
    if (id === null || catalog[String(id)]) continue;
    const derivedFromSkinId = id >= 1000 ? Math.floor(id / 1000) : null;
    const rawSourceChampId = numberField(row.assetChampionId, row.championId, row.championID);
    const sourceChampionId =
      rawSourceChampId !== null && rawSourceChampId !== id
        ? rawSourceChampId
        : derivedFromSkinId;
    if (sourceChampionId === null) continue;
    const classicChampionId = sourceChampionId >= 60000 && id >= 60000000 ? sourceChampionId - 60000 : sourceChampionId;
    const rawChampId = numberField(row.championId);
    const championId = (rawChampId !== null && rawChampId !== id ? rawChampId : null) ?? classicChampionId;
    const name = text(row.name, `Skin #${id % 1000}`);
    const nestedChampion = row.champion && typeof row.champion === 'object' ? row.champion as Record<string, unknown> : {};
    const championNameValue = text(row.championName ?? nestedChampion.name, championName(championId, champions));
    const alias = resolveChampionAlias(championNameValue, championId, text(row.championAlias ?? nestedChampion.alias));
    const assetPaths = [row.uncenteredSplashPath, row.splashPath, row.tilePath, row.loadScreenPath, row.iconPath].map(safeAssetPath).filter(Boolean);
    catalog[String(id)] = {
      id,
      championId,
      assetChampionId: numberField(row.assetChampionId, sourceChampionId) ?? championId,
      name,
      championName: championNameValue,
      championAlias: alias,
      skinNum: numberField(row.skinNum) ?? id % 1000,
      rarity: text(row.rarity).replace(/^k/i, '').toLowerCase() || undefined,
      description: text(row.description ?? row.blurb) || undefined,
      chromaCount: Array.isArray(row.chromas) ? row.chromas.length : numberField(row.chromaCount) ?? undefined,
      chromas: Array.isArray(row.chromas) ? row.chromas : undefined,
      isLegacy: typeof row.isLegacy === 'boolean' ? row.isLegacy : undefined,
      stillObtainable: typeof row.stillObtainable === 'boolean' ? row.stillObtainable : undefined,
      disabled: typeof row.disabled === 'boolean' ? row.disabled : undefined,
      assetPaths,
    };
  }
  return catalog;
}

export async function loadChampionCatalog(): Promise<ChampionCatalog> {
  if (!championCatalogPromise) {
    championCatalogPromise = Promise.all([
      fetchGameDataJSON('/api/ddragon/champions').catch(() => null),
      fetchGameDataJSON('/lol-game-data/assets/v1/champion-summary.json').catch(() => []),
    ]).then(([ddragon, summary]) => mergeChampionSources(ddragon, summary));
  }
  return championCatalogPromise;
}

export async function loadSkinCatalog(): Promise<Record<string, CatalogSkin>> {
  if (!skinCatalogPromise) {
    skinCatalogPromise = Promise.all([
      loadChampionCatalog(),
      fetchGameDataJSON('/lol-game-data/assets/v1/skins.json').catch(() => ({})),
    ]).then(([champions, skins]) => normalizeSkinCatalog(skins, champions));
  }
  return skinCatalogPromise;
}

export async function loadLeagueCatalog(): Promise<LeagueCatalog> {
  const [champions, skins] = await Promise.all([loadChampionCatalog(), loadSkinCatalog()]);
  return { champions, skins };
}

export function clearLeagueCatalogCache(): void {
  championCatalogPromise = null;
  skinCatalogPromise = null;
}

export function skinIDFromLootID(lootId: unknown): number | null {
  const match = text(lootId).match(/(?:^|_)CHAMPION_SKIN(?:_[A-Z]+)*_(\d+)$/i);
  return match ? numberField(match[1]) : null;
}

export function championIDFromLootID(lootId: unknown): number | null {
  const match = text(lootId).match(/(?:^|_)CHAMPION(?:_RENTAL)?_(\d+)$/i);
  return match ? numberField(match[1]) : null;
}

export function resolveLootDisplay(
  item: { lootId?: unknown; itemDesc?: unknown; localizedName?: unknown; type?: unknown },
  skins: Record<string, CatalogSkin>,
  champions: ChampionCatalog = {},
): { label: string; detail: string; skin?: CatalogSkin; championId?: number } {
  const lootId = text(item.lootId);
  const skinId = skinIDFromLootID(lootId);
  const skin = skinId === null ? undefined : skins[String(skinId)];
  const isRental = /RENTAL/i.test(lootId);
  if (skin) {
    const resolvedChamp =
      champions[String(skin.championId)]?.name ||
      (!/^Champion \d+$/.test(skin.championName) ? skin.championName : '') ||
      (skin.id >= 1000 ? champions[String(Math.floor(skin.id / 1000))]?.name || '' : '');
    const kind = isRental ? 'Skin Shard' : 'Skin Permanent';
    return {
      label: skin.name,
      detail: resolvedChamp ? `${resolvedChamp} · ${kind}` : kind,
      skin,
    };
  }

  const champId = championIDFromLootID(lootId);
  if (champId !== null) {
    const champ = champions[String(champId)];
    const label = text(item.localizedName ?? item.itemDesc, champ?.name || `Champion #${champId}`);
    return {
      label,
      detail: isRental ? 'Champion Shard' : 'Champion Permanent',
      championId: champId,
    };
  }

  const rawLabel = text(item.localizedName ?? item.itemDesc ?? lootId, 'League material');
  if (/^CHEST_/i.test(lootId) || /chest/i.test(String(item.type || ''))) {
    return { label: /^CHEST_/i.test(rawLabel) ? 'Hextech Chest' : rawLabel, detail: 'Loot Chest' };
  }
  if (/^MATERIAL_key$/i.test(lootId)) {
    return { label: rawLabel === lootId ? 'Hextech Key' : rawLabel, detail: 'Crafting Material' };
  }
  if (/^MATERIAL_key_fragment/i.test(lootId)) {
    return { label: rawLabel === lootId ? 'Key Fragment' : rawLabel, detail: 'Crafting Material' };
  }
  if (/clash/i.test(lootId)) {
    return { label: /^MATERIAL_/i.test(rawLabel) ? 'Clash Ticket' : rawLabel, detail: 'Tournament Entry' };
  }
  const typeLabel = text(item.type)
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return { label: rawLabel, detail: typeLabel || 'League material' };
}

function opaqueID(value: string): boolean {
  return value.length > 20 || /^[a-f0-9]{8}-[a-f0-9-]{20,}$/i.test(value);
}

export function resolveRewardDisplay(reward: unknown, skins: Record<string, CatalogSkin>, champions: ChampionCatalog, index: number): RewardDisplay {
  const rec = (reward && typeof reward === 'object' ? reward : {}) as Record<string, unknown>;
  const itemId = text(rec.itemId ?? rec.id ?? rec.rewardId);
  const type = text(rec.itemType ?? rec.type, 'Reward').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
  const skin = itemId ? skins[itemId] : undefined;
  if (skin) {
    return { label: skin.name, detail: `${skin.championName} · ${type} · Quantity ${numberField(rec.quantity) ?? 1}`, iconSources: getSkinArtSources(skin, 'grid'), skin };
  }
  const champion = type.toLowerCase().includes('champion') && itemId ? champions[itemId] : undefined;
  if (champion) {
    return { label: champion.name, detail: `${type} · Content ID ${itemId} · Quantity ${numberField(rec.quantity) ?? 1}`, iconSources: championIconSources(itemId, champions) };
  }
  const named = text(rec.name ?? rec.localizedName ?? rec.displayName);
  const label = named || (opaqueID(itemId) ? `${type} option ${index + 1}` : itemId ? `${type} · ${itemId}` : `${type} option ${index + 1}`);
  const detail = `${itemId ? (opaqueID(itemId) ? 'League reward' : 'Content ID') + ` ${itemId}` : 'League catalogued reward'} · Quantity ${numberField(rec.quantity) ?? 1}`;
  return { label, detail, iconSources: [] };
}

export function resolveMissionRewardVisual(reward: Record<string, unknown> | undefined): {
  label: string;
  iconSrc: string;
  kind: 'bxp' | 'be' | 'oe' | 'me' | 'rp' | 'loot' | 'generic';
} {
  if (!reward) return { label: 'Mission Reward', iconSrc: '', kind: 'generic' };
  const rawDesc = text(reward.description);
  const rawType = text(reward.type ?? reward.itemType ?? reward.rewardType).toUpperCase();
  const rawIcon = text(reward.iconUrl);
  const rawPath = text(reward.rawIconPath).toLowerCase();
  const itemId = text(reward.itemId ?? reward.id).toUpperCase();
  const qty = numberField(reward.quantity) ?? 0;

  if (rawType === 'PROGRESSION' || rawDesc.toUpperCase().includes('BXP') || rawPath.includes('season_bxp') || rawIcon.includes('Season_BXP')) {
    return {
      label: rawDesc || (qty > 0 ? `${qty.toLocaleString()} BXP` : 'Battle Pass XP'),
      iconSrc: rawIcon || '/lol-game-data/assets/ASSETS/Missions/Season_BXP.png',
      kind: 'bxp',
    };
  }
  if (rawType.includes('BLUE_ESSENCE') || rawPath.includes('currency_champion')) {
    return {
      label: rawDesc || (qty > 0 ? `${qty.toLocaleString()} BE` : 'Blue Essence'),
      iconSrc: '/league/blue-essence.svg',
      kind: 'be',
    };
  }
  if (rawType.includes('ORANGE_ESSENCE') || rawPath.includes('currency_cosmetic') || itemId === 'CURRENCY_COSMETIC') {
    return {
      label: rawDesc || (qty > 0 ? `${qty.toLocaleString()} OE` : 'Orange Essence'),
      iconSrc: '/league/orange-essence.png',
      kind: 'oe',
    };
  }
  if (rawType.includes('MYTHIC')) {
    return {
      label: rawDesc || (qty > 0 ? `${qty.toLocaleString()} ME` : 'Mythic Essence'),
      iconSrc: '/league/mythic-essence.svg',
      kind: 'me',
    };
  }
  if (rawType === 'RP' || itemId === 'CURRENCY_RP') {
    return {
      label: rawDesc || (qty > 0 ? `${qty.toLocaleString()} RP` : 'Riot Points'),
      iconSrc: '/league/riot-points.svg',
      kind: 'rp',
    };
  }
  if (rawType.includes('CHEST') || rawType.includes('SHARD') || rawType.includes('CAPSULE') || itemId.includes('CHEST') || itemId.includes('SKIN')) {
    return {
      label: rawDesc || (rawType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())) || 'Loot Capsule',
      iconSrc: rawIcon,
      kind: 'loot',
    };
  }
  const cleanType = rawType ? rawType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : 'Reward';
  return {
    label: rawDesc || (qty > 0 ? `${qty.toLocaleString()} ${cleanType}` : cleanType),
    iconSrc: rawIcon,
    kind: 'generic',
  };
}

export function skinArtSources(skin: CatalogSkin, view: SkinView = 'grid'): string[] {
  return [...skin.assetPaths, ...getSkinArtSources(skin, view)].filter((source, index, sources) => sources.indexOf(source) === index);
}
