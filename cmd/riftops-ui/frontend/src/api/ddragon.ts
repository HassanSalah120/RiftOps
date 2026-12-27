import { fetchCachedJSON, fetchSWRJSON, invalidateCachedJSON } from './client.ts';
import type { ProfilePreset } from './lcu.ts';

export function fetchDDragonVersion(): Promise<{ version: string }> {
  return fetchCachedJSON('/api/ddragon/version', 6 * 60 * 60 * 1000);
}

export interface DDChampion {
  id: string;
  key: string;
  name: string;
  title: string;
  blurb: string;
  tags: string[];
  image: { full: string; sprite: string; group: string };
}

export interface DDChampionList {
  data: Record<string, DDChampion>;
}

export function fetchDDChampions(): Promise<DDChampionList> {
  return fetchCachedJSON('/api/ddragon/champions', 24 * 60 * 60 * 1000);
}

export interface DDProfileIcon {
  id: number;
  image: { full: string; sprite: string; group: string };
  name: string;
  lcuImagePath?: string;
}

export interface DDProfileIconList {
  data: Record<string, DDProfileIcon>;
}

export function fetchDDProfileIcons(): Promise<DDProfileIconList> {
  return fetchCachedJSON('/api/ddragon/profile-icons', 24 * 60 * 60 * 1000);
}

export interface LCUProfileIconMetadata {
  id: number;
  title?: string;
  yearReleased?: number;
  isLegacy?: boolean;
  imagePath?: string;
}

export function fetchLCUProfileIconMetadata(): Promise<LCUProfileIconMetadata[]> {
  return fetchCachedJSON<unknown>('/api/lcu/profile-icons', 6 * 60 * 60 * 1000).then((data) => Array.isArray(data) ? data as LCUProfileIconMetadata[] : []);
}

export interface LCUProfileIconInventory {
  iconIds: number[];
  complete: boolean;
  source: string;
}

export function fetchLCUOwnedProfileIcons(force = false): Promise<LCUProfileIconInventory> {
  return fetchSWRJSON<Partial<LCUProfileIconInventory>>('/api/lcu/profile-icons/owned', {
    staleMs: 120_000,
    ttlMs: 1_800_000,
    force,
    errorFallback: 'Profile icon ownership is unavailable',
  }).then((body) => ({
    iconIds: Array.isArray(body.iconIds) ? body.iconIds.filter((id) => Number.isInteger(id) && id > 0) : [],
    complete: body.complete === true,
    source: String(body.source || ''),
  }));
}
export interface ProfileRegaliaChoice { id: string; name: string; description?: string; assetPath?: string; regaliaType?: string }
export interface ProfileRegaliaInventory { current: Record<string, unknown>; titles: ProfileRegaliaChoice[]; tokens: ProfileRegaliaChoice[]; banners: ProfileRegaliaChoice[]; crests: ProfileRegaliaChoice[]; mutation: string }
export function fetchLCUProfileRegalia(force = false): Promise<ProfileRegaliaInventory> {
  return fetchSWRJSON<ProfileRegaliaInventory>('/api/lcu/profile-regalia', {
    staleMs: 45_000,
    ttlMs: 900_000,
    force,
    errorFallback: 'Profile regalia is unavailable',
  });
}
export function applyLCUProfileRegalia(selection: Partial<ProfilePreset>): Promise<{ ok: boolean; partial?: boolean; results: Record<string, string> }> {
  return fetch('/api/lcu/profile-regalia', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(selection) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the profile-regalia change');
    invalidateCachedJSON('/api/lcu/profile-regalia');
    invalidateCachedJSON('/api/lcu/profile-background');
    return response.json();
  });
}

export const DDBASE = 'https://ddragon.leagueoflegends.com';
export const CDRAGON_BASE = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default';
export function ddChampionIcon(version: string, champId: string) { return `${DDBASE}/cdn/${version}/img/champion/${champId}.png`; }
export function ddChampionSplash(champId: string, skinNum = 0) { return `${DDBASE}/cdn/img/champion/splash/${champId}_${skinNum}.jpg`; }
export function cdragonAssetUrl(lcuPath: string): string {
  const clean = String(lcuPath || '').trim().replaceAll('\\', '/');
  if (!clean.startsWith('/lol-game-data/assets/')) return '';
  return `${CDRAGON_BASE}/${clean.slice('/lol-game-data/assets/'.length).toLowerCase()}`;
}
export function ddProfileIcon(version: string, id: number) {
  if (!Number.isFinite(id) || id < 0) return '';
  const query = new URLSearchParams({ id: String(Math.trunc(id)) });
  if (version.trim()) query.set('version', version.trim());
  return `/api/ddragon/profile-icon?${query.toString()}`;
}
