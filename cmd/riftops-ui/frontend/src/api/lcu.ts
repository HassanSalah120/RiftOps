import { expansionJSON, fetchCachedJSON, fetchSWRJSON, invalidateCachedJSON } from './client.ts';
import type { AccountCurrencies, AccountHonor, ApexCutoffs } from './profiles.ts';

export interface LCUSummoner {
  summonerId: number;
  accountId: number;
  puuid: string;
  displayName: string;
  gameName: string;
  tagLine: string;
  profileIconId: number;
  summonerLevel: number;
  xpSinceLastLevel?: number;
  xpUntilNextLevel: number;
  percentCompleteForNext: number;
}

export interface LCULeagueWarnings {
  daysUntilDecay?: number;
  demotionWarning?: number;
  displayDecayWarning?: boolean;
  timeUntilInactivityStatusChanges?: number;
}

export interface LCULeagueEntry {
  queueType: string;
  tier: string;
  rank: string;
  division?: string;
  leaguePoints: number;
  wins: number;
  losses: number;
  warnings?: LCULeagueWarnings;
  miniSeries?: { target: number; progress: string; wins: number; losses: number };
}

export interface LCUChampionMastery {
  championId: number;
  championLevel: number;
  championPoints: number;
  lastPlayTime: number;
  championPointsSinceLastLevel: number;
  championPointsUntilNextLevel: number;
  chestGranted: boolean;
}

export interface LCUProfile {
  summoner: LCUSummoner;
  league: LCULeagueEntry[];
  mastery: LCUChampionMastery[];
  leagueError?: string;
  masteryError?: string;
}

export interface LCUStatus {
  connected: boolean;
  leagueReady: boolean;
  authSource: string;
  detail?: string;
}

export function getLCUStatus(): Promise<LCUStatus> {
  return fetch('/api/lcu/status').then((r) => r.json());
}

const OFFLINE_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function fetchLCUProfile(force = false): Promise<LCUProfile> {
  return fetchSWRJSON<LCUProfile>('/api/lcu/profile', {
    staleMs: 15_000,
    ttlMs: OFFLINE_SNAPSHOT_TTL_MS,
    force,
    errorFallback: 'LCU not connected',
  });
}

export interface ClashRosterSlot {
  position: string;
  state: string;
  ticket: string;
  yours: boolean;
}

export interface ClashMatch {
  round: number;
  status: string;
  loserBracket: boolean;
  opponentTag?: string;
  opponentAssigned: boolean;
  gameStarted: boolean;
  win?: boolean;
  highestPlace?: number;
  lowestPlace?: number;
}

export interface ClashScoutChampion {
  position: string;
  championId: number;
}

export interface ClashView {
  active: boolean;
  phase?: string;
  state?: string;
  queueId?: number;
  restricted: boolean;
  ready: boolean;
  tier?: number;
  bracketSize?: number;
  wins: number;
  losses: number;
  points: number;
  yourPosition?: string;
  scoutingSeconds?: number;
  rankRestricted: boolean;
  smsRestricted: boolean;
  roster?: ClashRosterSlot[];
  current?: ClashMatch;
  completed?: ClashMatch[];
  opponent?: { tag?: string; champions?: ClashScoutChampion[] };
  rewards: { seasonVp: number; themeVp: number; kinds?: string[] };
  history?: { endTimeMs: number; tier: number; wins: number; games: number; tag?: string }[];
}

export function fetchClashView(force = false): Promise<ClashView> {
  return fetchSWRJSON<ClashView>('/api/lcu/clash', { staleMs: 30_000, ttlMs: OFFLINE_SNAPSHOT_TTL_MS, force, errorFallback: 'Clash is unavailable' });
}

export function launchLCULeague(): Promise<{ launched: boolean }> {
  return fetch('/api/lcu/launch-league', { method: 'POST' }).then((r) => {
    if (!r.ok) throw new Error('Failed to launch League');
    return r.json();
  });
}

export function fetchLCUMatchHistory(begin = 0, end = begin + 50, force = false): Promise<Record<string, unknown>> {
  return fetchSWRJSON<Record<string, unknown>>(`/api/lcu/match-history?begin=${encodeURIComponent(begin)}&end=${encodeURIComponent(end)}`, {
    staleMs: 30_000,
    ttlMs: OFFLINE_SNAPSHOT_TTL_MS,
    force,
    errorFallback: 'Failed to fetch match history',
  });
}

export function fetchLCUSkins(force = false): Promise<Record<string, unknown>> {
  return fetchSWRJSON<Record<string, unknown>>('/api/lcu/skins', {
    staleMs: 120_000,
    ttlMs: OFFLINE_SNAPSHOT_TTL_MS,
    force,
    errorFallback: 'Failed to fetch skin collection',
  });
}

export function fetchLCUBackgroundChampions(): Promise<Record<string, unknown>> {
  return fetchCachedJSON('/api/lcu/background-champions', 24 * 60 * 60 * 1000);
}

export function fetchLCUBackgroundSkins(championId: number): Promise<Record<string, unknown>> {
  return fetchCachedJSON(`/api/lcu/background-skins?championId=${encodeURIComponent(championId)}`, 24 * 60 * 60 * 1000);
}

export function lcuAutoAccept(): Promise<{ accepted: boolean }> {
  return fetch('/api/lcu/auto-accept', { method: 'POST' }).then((r) => {
    if (!r.ok) throw new Error('Ready check not active');
    return r.json();
  });
}

export function lcuDeclineReady(): Promise<{ declined: boolean }> {
  return fetch('/api/lcu/decline-ready', { method: 'POST' }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Ready check decline failed');
    return r.json();
  });
}

export function lcuAutoRequeue(): Promise<{ requeued: boolean }> {
  return fetch('/api/lcu/auto-requeue', { method: 'POST' }).then((r) => {
    if (!r.ok) throw new Error('Failed to requeue');
    return r.json();
  });
}

export function lcuStopQueue(): Promise<{ stopped: boolean }> {
  return fetch('/api/lcu/stop-queue', { method: 'POST' }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Failed to stop matchmaking');
    return r.json();
  });
}

export function lcuQuitCustomSession(): Promise<{ quit: boolean }> {
  return fetch('/api/lcu/quit-custom', { method: 'POST' }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Could not leave the custom or practice game');
    return r.json();
  });
}

export function lcuCustomStart(): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/custom-start', { method: 'POST' }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Failed to start custom game');
    return r.json();
  });
}

export function lcuPlayAgain(): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/play-again', { method: 'POST' }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Play Again is not available yet');
    return r.json();
  });
}

export function lcuClaimEventRewards(): Promise<{ claimed: number }> {
  return fetch('/api/lcu/claim-event-rewards', { method: 'POST' }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Event rewards are not available yet');
    invalidateCachedJSON('/api/lcu/progress');
    invalidateCachedJSON('/api/lcu/loot');
    invalidateCachedJSON('/api/lcu/wallet');
    return r.json();
  });
}

export interface HonorPlayer {
  puuid: string;
  summonerId: number;
  summonerName: string;
  championName: string;
  championId: number;
}

export interface HonorBallot {
  gameId: number;
  eligibleAllies: HonorPlayer[];
  eligibleOpponents: HonorPlayer[];
  votePool?: { votes: number };
}

export interface HonorPlayerPayload {
  puuid: string;
  summonerId: number;
  gameId?: number;
  honorType?: string;
}

export function fetchHonorBallot(): Promise<HonorBallot> {
  return fetch('/api/lcu/honor-ballot').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Honor is not available right now.');
    return r.json();
  });
}

export function honorPlayer(payload: HonorPlayerPayload): Promise<Record<string, unknown>> {
  return fetch('/api/lcu/honor-player', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'The League client rejected the honor action.');
    return r.json().catch(() => null);
  });
}

export function lcuSetStatusMessage(message: string): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/status-message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Failed to update status message');
    return r.json().catch(() => ({ ok: true }));
  });
}

export function lcuSetAvailability(availability: string): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/availability', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ availability }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Failed to update availability');
    return r.json().catch(() => ({ ok: true }));
  });
}

export function setAppearOffline(offline: boolean): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/appear-offline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ offline }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Failed to update appear-offline');
    return r.json().catch(() => ({ ok: true }));
  });
}

export async function fetchApexCutoffs(queue = 'RANKED_SOLO_5x5'): Promise<ApexCutoffs> {
  return fetchSWRJSON<ApexCutoffs>(`/api/lcu/apex-cutoffs?queue=${encodeURIComponent(queue)}`, { staleMs: 60_000, ttlMs: 900_000, errorFallback: 'Failed to fetch apex cutoffs' });
}

export async function fetchLCUHonor(): Promise<AccountHonor> {
  return fetchSWRJSON<AccountHonor>('/api/lcu/honor', { staleMs: 30_000, ttlMs: OFFLINE_SNAPSHOT_TTL_MS, errorFallback: 'Failed to fetch honor status' });
}

export interface CurrentProfileBackground {
  backgroundSkinId: number;
  name?: string;
  previewAssetPath?: string;
  splashAssetPath?: string;
}

export async function fetchCurrentProfileBackground(): Promise<CurrentProfileBackground> {
  return fetchSWRJSON<CurrentProfileBackground>('/api/lcu/profile-background', { staleMs: 45_000, ttlMs: 900_000, errorFallback: 'Failed to fetch profile background' });
}

export function lcuDodge(): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/dodge', { method: 'POST' }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Failed to dodge match');
    return r.json().catch(() => ({ ok: true }));
  });
}


export function lcuAutoRoles(first: string, second: string): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/auto-roles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ first, second }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Failed to set role preferences');
    return r.json();
  });
}

export function fetchLCULoot(force = false): Promise<Record<string, unknown>> {
  return fetchSWRJSON<Record<string, unknown>>('/api/lcu/loot', { staleMs: 25_000, ttlMs: OFFLINE_SNAPSHOT_TTL_MS, force, errorFallback: 'League loot inventory is unavailable' });
}

export function fetchLCUWallet(force = false): Promise<AccountCurrencies & Record<string, number>> {
  return fetchSWRJSON<AccountCurrencies & Record<string, number>>('/api/lcu/wallet', { staleMs: 25_000, ttlMs: OFFLINE_SNAPSHOT_TTL_MS, force, errorFallback: 'League wallet is unavailable' });
}

export function fetchLCULootRecipes(lootId: string): Promise<Record<string, unknown>[]> {
  return fetchSWRJSON<Record<string, unknown>[]>(`/api/lcu/loot/recipes?lootId=${encodeURIComponent(lootId)}`, { staleMs: 60_000, ttlMs: 600_000, errorFallback: 'Crafting recipes are unavailable' })
    .then((body) => Array.isArray(body) ? body : []);
}

export function craftLCULootRecipe(recipeName: string, lootIds: string[], repeat = 1): Promise<Record<string, unknown>> {
  return fetch('/api/lcu/loot/craft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipeName, lootIds, repeat }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the crafting action');
    invalidateCachedJSON('/api/lcu/loot');
    invalidateCachedJSON('/api/lcu/wallet');
    invalidateCachedJSON('/api/lcu/skins');
    const contentType = response.headers.get('content-type') || '';
    return contentType.includes('application/json') ? response.json() : null;
  });
}


export function fetchLCUFriends(): Promise<unknown> {
  return fetchSWRJSON('/api/lcu/friends', { staleMs: 15_000, ttlMs: OFFLINE_SNAPSHOT_TTL_MS, errorFallback: 'League friends are unavailable' });
}

export interface SocialSnapshot {
  friends: unknown;
  friendRequests: unknown;
  friendGroups: unknown;
  lobby?: unknown;
  clientRegion?: string;
  chatConnected?: boolean;
  warnings?: string[];
  fetchedAt: string;
}

export function fetchLCUSocial(signal?: AbortSignal, force = false): Promise<SocialSnapshot> {
  return fetchSWRJSON<SocialSnapshot>('/api/lcu/social', { signal, staleMs: 15_000, ttlMs: OFFLINE_SNAPSHOT_TTL_MS, force, errorFallback: 'League social data is unavailable' });
}

export function actOnLCUFriendRequest(pid: string, action: 'accept' | 'decline' | 'delete'): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/friend-request-action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pid, action }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the friend request action');
    invalidateCachedJSON('/api/lcu/social');
    invalidateCachedJSON('/api/lcu/friends');
    return response.json();
  });
}

export function inviteLCUFriends(summonerIds: string[]): Promise<{ ok: boolean; invited: number }> {
  return fetch('/api/lcu/social-invite', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ summonerIds }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the invitation');
    return response.json();
  });
}

export function fetchLCUCustomBots(): Promise<Record<string, unknown>[]> {
  return fetch('/api/lcu/custom-bots').then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Custom bots are unavailable');
    const body = await response.json();
    return Array.isArray(body) ? body : [];
  });
}

export function addLCUCustomBot(championId: number, difficulty: string, teamId: '100' | '200'): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/custom-bots', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ championId, difficulty, teamId }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the custom bot');
    return response.json();
  });
}

export function muteLCUChampSelectPlayer(puuid: string, muted: boolean): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/champ-select/mute', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ puuid, muted }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the mute action');
    return response.json();
  });
}

export interface BalanceCatalog {
  patch: string;
  arenaAugments: Array<{ id?: number; name?: string; nameTRA?: string; simpleNameTRA?: string; rarity?: string; augmentSmallIconPath?: string }>;
  arenaStatus: 'supported' | 'unavailable';
  aramBalance: unknown[];
  aramStatus: 'supported' | 'unavailable';
  aramDetail?: string;
}

export function fetchLCUBalanceCatalog(signal?: AbortSignal): Promise<BalanceCatalog> {
  return fetchSWRJSON<Partial<BalanceCatalog>>('/api/lcu/balance-catalog', { signal, staleMs: 30 * 60_000, ttlMs: 6 * 60 * 60_000, errorFallback: 'Balance catalogue is unavailable for this League patch' })
    .then((body) => ({ patch: String(body.patch || ''), arenaStatus: body.arenaStatus || 'unavailable', aramStatus: body.aramStatus || 'unavailable', aramDetail: body.aramDetail, arenaAugments: Array.isArray(body.arenaAugments) ? body.arenaAugments : [], aramBalance: Array.isArray(body.aramBalance) ? body.aramBalance : [] }));
}

export interface ReplayStatus { gameId: number; status: 'ready' | 'downloading' | 'available' | 'expired' | 'failed' | 'unavailable'; progress?: number; leagueState?: string; error?: string; detail?: string }
export function fetchLCUReplay(gameId: number): Promise<ReplayStatus> {
  return fetch(`/api/lcu/replay?gameId=${encodeURIComponent(gameId)}`).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Replay metadata is unavailable');
    return response.json();
  });
}

export function replayAction(gameId: number, action: 'download' | 'watch'): Promise<{ ok: boolean }> {
  return fetch(`/api/lcu/replay?gameId=${encodeURIComponent(gameId)}&action=${action}`, { method: 'POST' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the replay action');
    return response.json();
  });
}
export function fetchReplayStatus(gameId: number, signal?: AbortSignal): Promise<ReplayStatus> {
  return fetch(`/api/lcu/replay-status?gameId=${encodeURIComponent(gameId)}`, { cache: 'no-store', signal }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Replay status is unavailable'); return response.json(); });
}


export interface ProfilePreset {
  id: string;
  name: string;
  accountKey: string;
  iconId?: number;
  backgroundSkinId?: number;
  titleId?: number;
  bannerId?: number;
  bannerAccent?: string;
  tokenIds?: number[];
  preferredBannerType?: string;
  preferredCrestType?: string;
  selectedPrestigeCrest?: number;
  statusMessage?: string;
}

export function fetchProfilePresets(force = false): Promise<ProfilePreset[]> {
  return fetchSWRJSON<ProfilePreset[]>('/api/profile-presets', { staleMs: 45_000, ttlMs: 900_000, force, errorFallback: 'Profile presets are unavailable' })
    .then((body) => Array.isArray(body) ? body : []);
}

export function saveProfilePreset(preset: Omit<ProfilePreset, 'accountKey'>): Promise<ProfilePreset> {
  return fetch('/api/profile-presets', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(preset),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not save profile preset');
    invalidateCachedJSON('/api/profile-presets');
    return response.json();
  });
}

export function deleteProfilePreset(id: string): Promise<void> {
  return fetch(`/api/profile-presets?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not delete profile preset');
    invalidateCachedJSON('/api/profile-presets');
  });
}

export function applyProfilePreset(id: string, previewId: string): Promise<{ ok: boolean; partial?: boolean; results: Record<string, string> }> {
  return fetch('/api/profile-presets/apply', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, previewId }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not apply profile preset');
    invalidateCachedJSON('/api/lcu/profile-regalia');
    invalidateCachedJSON('/api/lcu/profile-background');
    return response.json();
  });
}
export function previewProfilePreset(id: string): Promise<{ previewId: string; current: unknown; proposed: ProfilePreset; expiresAt: string; requiresConfirmation: boolean }> {
  return fetch('/api/profile-presets/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Could not preview profile preset'); return response.json(); });
}



export interface ItemSetSnapshot { id: string; accountKey: string; createdAt: string }
export function applyManagedItemSet(input: { name: string; championIds: string[]; mode?: string; map?: string; blocks: Array<{ type: string; items: Array<{ id: string; count: number }> }> }): Promise<{ ok: boolean; itemSet: { uid: string; name: string } }> {
  return fetch('/api/lcu/item-sets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the managed item set');
    return response.json();
  });
}
export function fetchItemSetSnapshots(): Promise<ItemSetSnapshot[]> {
  return fetch('/api/lcu/item-sets?snapshots=1', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Item-set snapshots are unavailable');
    const body = await response.json(); return Array.isArray(body) ? body : [];
  });
}
export function rollbackManagedItemSet(rollbackId: string): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/item-sets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rollbackId }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the item-set rollback');
    return response.json();
  });
}

export interface LootOperationItem { targetId?: string; lootId: string; recipeName: string; lootIds: string[]; repeat: number; label?: string; outputs?: unknown }
export interface ReviewedOperationPreview { id: string; kind: string; targetIds: string[]; lootItems?: LootOperationItem[]; confirmation: string; expiresAt: string; state: string }

export function previewReviewedOperation(kind: string, targetIds: string[]): Promise<ReviewedOperationPreview> {
  return fetch('/api/operations/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, targetIds }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not prepare the reviewed operation');
    return response.json();
  });
}

export function previewLootOperation(lootItems: LootOperationItem[]): Promise<ReviewedOperationPreview> {
  return fetch('/api/operations/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'loot-craft', lootItems }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not prepare the reviewed loot operation');
    return response.json();
  });
}

export function executeReviewedOperation(id: string, confirmation: string): Promise<{ id: string; state: string }> {
  return fetch('/api/operations/execute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, confirmation }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not start the reviewed operation');
    invalidateCachedJSON('/api/lcu/loot');
    invalidateCachedJSON('/api/lcu/wallet');
    invalidateCachedJSON('/api/lcu/progress');
    invalidateCachedJSON('/api/lcu/loadouts');
    invalidateCachedJSON('/api/lcu/social');
    invalidateCachedJSON('/api/lcu/skins');
    return response.json();
  });
}

export function fetchReviewedOperation(id: string): Promise<{ id: string; state: string; total: number; completed: number; results: Array<{ targetId: string; status: string; detail?: string }> }> {
  return fetch(`/api/operations/status?id=${encodeURIComponent(id)}`, { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Operation status is unavailable');
    return response.json();
  });
}

export function cancelReviewedOperation(id: string): Promise<{ id: string; state: string }> {
  return fetch('/api/operations/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not cancel the operation');
    return response.json();
  });
}

export interface ReviewedOperationReceipt {
  id: string;
  kind: string;
  createdAt: string;
  completedAt?: string;
  total: number;
  succeeded: number;
  failed: number;
  cancelled: boolean;
  items: Array<{ targetId: string; status: string; detail?: string }>;
}

export function fetchReviewedOperationReceipts(): Promise<ReviewedOperationReceipt[]> {
  return fetch('/api/operations/receipts', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Operation receipts are unavailable');
    const body = await response.json();
    return Array.isArray(body) ? body : [];
  });
}

export function clearReviewedOperationReceipts(): Promise<void> {
  return fetch('/api/operations/receipts/clear', { method: 'POST' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not clear operation receipts');
  });
}


export interface ChatPrivacy {
  mutes: Array<{ puuid: string; playerMuted: boolean; settingsMuted: boolean; systemMuted: boolean }>;
  settings: Record<string, boolean>;
}
export function fetchLCUChatPrivacy(): Promise<ChatPrivacy> { return expansionJSON('/api/lcu/chat/privacy'); }
export function updateLCUChatMutes(puuids: string[], muted: boolean): Promise<{ ok: boolean; updated: string[] }> { return expansionJSON('/api/lcu/chat/mutes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ puuids, muted }) }); }
export function updateLCUChatSettings(settings: Record<string, boolean>): Promise<Record<string, boolean>> { return expansionJSON('/api/lcu/chat/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) }); }

export interface ProgressMissions { missions: Record<string, unknown>[]; series: Record<string, unknown>[]; refreshedAt: string }
export interface ProgressRewards { grants: Record<string, unknown>[] }
export interface ProgressMastery { totalScore: number; champions: Record<string, unknown>[]; milestones?: unknown; notification?: { championId: number; grade: string; pointsGained: number; won: boolean } | null; rewardGrants: Record<string, unknown>[] }
export function fetchProgressMissions(): Promise<ProgressMissions> { return expansionJSON('/api/lcu/progress/missions'); }
export function fetchProgressRewards(status = 'PENDING_SELECTION'): Promise<ProgressRewards> { return expansionJSON(`/api/lcu/progress/rewards?status=${encodeURIComponent(status)}`); }
export function fetchProgressMastery(): Promise<ProgressMastery> { return expansionJSON('/api/lcu/progress/mastery'); }
export function markProgressRewardsViewed(grantIds: string[]): Promise<{ ok: boolean }> { return expansionJSON('/api/lcu/progress/rewards/viewed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grantIds }) }); }
export function replayProgressReward(rewardGroupId: string): Promise<{ ok: boolean }> { return expansionJSON('/api/lcu/progress/rewards/replay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rewardGroupId }) }); }
export function acknowledgeProgressMastery(): Promise<{ ok: boolean }> { return expansionJSON('/api/lcu/progress/mastery/notification/ack', { method: 'POST' }); }
export function dismissProgressMasteryGrant(id: string): Promise<{ ok: boolean }> { return expansionJSON('/api/lcu/progress/mastery/reward-grant/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); }
export function scoutProgressMastery(puuids: string[]): Promise<Record<string, unknown>[]> { return expansionJSON('/api/lcu/mastery/scouting', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ puuids }) }); }

export interface LeagueLoadoutItem {
  id?: string | number;
  name?: string;
  scope?: string;
  loadout?: Record<string, unknown>;
  slots?: Record<string, unknown>;
}
export interface LeagueLoadouts { ready: boolean; items: LeagueLoadoutItem[] }
export function fetchLeagueLoadouts(scope = 'account', itemId = ''): Promise<LeagueLoadouts> { const query = new URLSearchParams({ scope }); if (itemId) query.set('itemId', itemId); return expansionJSON(`/api/lcu/loadouts?${query.toString()}`); }

export interface ExpandedReviewedOperationRequest {
  kind: string;
  rewardSelections?: Array<{ grantId: string; rewardGroupId: string; selections: string[] }>;
  customJoin?: { gameId: number; asSpectator: boolean; password?: string };
  invitation?: { invitationId: string };
  customSession?: { lobbyId: string };
  loadoutChange?: { id: string; name?: string };
  muteUpdate?: { puuids: string[]; muted: boolean };
}
export function previewExpandedReviewedOperation(request: ExpandedReviewedOperationRequest): Promise<ReviewedOperationPreview & { details?: Record<string, unknown> }> {
  return expansionJSON('/api/operations/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) });
}

export interface ClientSettingsBackup { id: string; name: string; accountKey: string; createdAt: string }
export function fetchClientSettingsBackups(): Promise<ClientSettingsBackup[]> {
  return fetch('/api/lcu/client-settings-backups', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Client settings backups are unavailable');
    const body = await response.json(); return Array.isArray(body) ? body : [];
  });
}
export function createClientSettingsBackup(name: string): Promise<ClientSettingsBackup> {
  return fetch('/api/lcu/client-settings-backups', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not create settings backup');
    return response.json();
  });
}
export function deleteClientSettingsBackup(id: string): Promise<void> {
  return fetch(`/api/lcu/client-settings-backups?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not delete settings backup');
  });
}
export function previewClientSettingsRestore(id: string): Promise<{ backup: ClientSettingsBackup; changes: string[]; changeCount: number; restoreConfirmation: string }> {
  return fetch('/api/lcu/client-settings-backups/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not preview settings restore');
    return response.json();
  });
}
export function restoreClientSettingsBackup(id: string, confirmation: string): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/client-settings-backups/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, confirmation }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not restore settings backup');
    return response.json();
  });
}

export function fetchPendingRewards(): Promise<Record<string, unknown>> {
  return fetch('/api/lcu/pending-rewards', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Pending rewards are unavailable');
    return response.json();
  });
}
export function selectPendingReward(grantId: string, rewardGroupId: string, selections: string[]): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/pending-rewards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grantId, rewardGroupId, selections }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the reward selection');
    return response.json();
  });
}

export interface CapabilityStatus { id: string; status: 'supported' | 'unavailable' | 'changed'; detail?: string; patch?: string }
export function fetchLCUCapabilities(): Promise<CapabilityStatus[]> {
  return fetch('/api/lcu/capabilities', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'LCU capability diagnostics are unavailable');
    const body = await response.json(); return Array.isArray(body) ? body : [];
  });
}

export function rollbackItemSets(rollbackId: string): Promise<{ ok: boolean; rollbackId: string }> {
  return fetch('/api/lcu/item-sets/rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rollbackId }) }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Could not roll back item sets'); return response.json(); });
}

export function fetchLCUGameDetail(gameId: number): Promise<Record<string, unknown>> {
  return fetchCachedJSON<Record<string, unknown>>(`/api/lcu/game-detail?gameId=${gameId}`, 60 * 60 * 1000);
}
