import type { DraftEventsSnapshot } from '../types.ts';
import type { PickRole, RolePickPlan } from '../lib/champSelectFlow.ts';
import { expansionJSON, fetchCachedJSON } from './client.ts';
import type { LCUStatus } from './lcu.ts';

export interface QoLPreferences {
  autoAccept: boolean;
  autoAcceptDelaySeconds?: number;
  autoAcceptRandomDelay?: boolean;
  autoPlayAgain: boolean;
  autoHonor: boolean;
  autoStartQueue: boolean;
  autoClaimRewards: boolean;
  grindMode: boolean;
  rolePresets?: Record<string, RolePreset>;
  playFlow?: Partial<PlayFlowPreferences>;
}

export interface PlayFlowPreferences {
  primaryRole: string;
  secondaryRole: string;
  pickChampionId: number;
  fallbackPickChampionId: number;
  banChampionId: number;
  fallbackBanChampionId: number;
  pickRunePageId: number;
  fallbackPickRunePageId: number;
  pickTimingMode: 'immediate' | 'last-second' | 'after';
  pickTimingSeconds: number;
  banTimingMode: 'immediate' | 'last-second' | 'after';
  banTimingSeconds: number;
  selectedQueue: number;
  autoRoles: boolean;
  autoQueue: boolean;
  autoAccept: boolean;
  autoAcceptDelaySeconds: number;
  autoAcceptRandomDelay: boolean;
  autoBan: boolean;
  autoPick: boolean;
  roleAwarePicks: boolean;
  rolePickPlans: Partial<Record<PickRole, RolePickPlan>>;
  autoPickOrderToLast: boolean;
  autoPickOrderTarget: 'latest' | 'pick-1' | 'pick-2' | 'pick-3' | 'pick-4' | 'pick-5';
  instantLock: boolean;
  autoRoleQuestLoadout: boolean;
  arenaBraveryPick: boolean;
  arenaPickPriority: ArenaPriorityItem[];
  aramChampionPriority: number[];
}

export type ArenaPriorityItem =
  | { type: 'bravery' }
  | { type: 'champion'; championId: number }
  | { type: 'firstAvailable' };

export type PlayFlowCycleMode = 'single' | 'repeat';
export type PlayFlowRuntimeStage = 'idle' | 'preflight' | 'lobby' | 'matchmaking' | 'ready-check' | 'champ-select' | 'in-game' | 'post-game' | 'blocked' | 'stopped';
export type PlayFlowQueueKind = 'role-based' | 'roleless' | 'arena' | 'aram' | 'practice' | 'custom';

export interface PlayFlowRuntimeStatus {
  active: boolean;
  runId?: string;
  cycleMode: PlayFlowCycleMode;
  stage: PlayFlowRuntimeStage;
  queueId?: number;
  queueKind?: PlayFlowQueueKind;
  message: string;
  countdownMs?: number;
  startedAt?: string;
  updatedAt: string;
  stopReason?: string;
}

export function fetchPlayFlowRuntime(): Promise<PlayFlowRuntimeStatus> {
  return fetch('/api/play-flow/runtime', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Full Auto status is unavailable');
    return response.json() as Promise<PlayFlowRuntimeStatus>;
  });
}

export function startPlayFlowRuntime(cycleMode: PlayFlowCycleMode): Promise<PlayFlowRuntimeStatus> {
  return fetch('/api/play-flow/runtime/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cycleMode }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Full Auto could not start');
    return response.json() as Promise<PlayFlowRuntimeStatus>;
  });
}

export function stopPlayFlowRuntime(): Promise<PlayFlowRuntimeStatus> {
  return fetch('/api/play-flow/runtime/stop', { method: 'POST' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Full Auto could not stop');
    return response.json() as Promise<PlayFlowRuntimeStatus>;
  });
}

export function fetchPlayFlowDraftEvents(): Promise<DraftEventsSnapshot> {
  return fetch('/api/play-flow/draft/events', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Draft events are unavailable');
    return response.json() as Promise<DraftEventsSnapshot>;
  });
}

export interface RolePreset {
  first: string;
  second: string;
}

export interface QueuePresetsResponse {
  presets: Record<string, RolePreset>;
  queues: Record<string, string>;
}

export function fetchQueuePresets(): Promise<QueuePresetsResponse> {
  return fetch('/api/qol/queue-presets').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Failed to load queue presets');
    return r.json();
  });
}

export function saveQueuePreset(queue: string, first: string, second: string): Promise<Record<string, RolePreset>> {
  return fetch('/api/qol/queue-presets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queue, preset: { first, second } }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Failed to save queue preset');
    return r.json();
  });
}

export interface LCUHealth {
  connected: boolean;
  latencyMs: number;
  uptime: number;
  memoryMB: number;
  cpuPercent: number;
}

export function fetchLCUHealth(): Promise<LCUHealth> {
  return fetch('/api/lcu/health').then((r) => r.json());
}

export interface ServerStatusItem {
  server_name: string;
  status: string;
  message?: string;
}

export function fetchServerStatus(region?: string): Promise<ServerStatusItem[]> {
  const q = region ? `?region=${encodeURIComponent(region)}` : '';
  return fetch(`/api/lcu/server-status${q}`).then((r) => r.json());
}

export interface QoLState {
  phase: string;
  availability: string;
  statusMessage: string;
  profileIconId: number;
  queueState: string;
  firstRole: string;
  secondRole: string;
  backgroundSkinId: number;
  readyCheck?: Record<string, unknown>;
  queueId?: number;
  isCustom?: boolean;
}

/** Optional payload returned by the LCU gameflow session endpoint. Riot does
 * not keep this shape stable across client versions, so fields are treated as
 * best-effort and the UI only renders values that are present. */
export interface LCUGameflowSession {
  gameData?: Record<string, unknown>;
  gameClient?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface GameClientData {
  available: boolean;
  updatedAt?: string;
  gameData?: {
    gameId?: string;
    gameTime?: number;
    queueId?: number;
    gameMode?: string;
    mapName?: string;
    mapNumber?: number;
    mode?: string;
    platformId?: string;
    arena?: Record<string, unknown>;
  };
  arena?: Record<string, unknown>;
  activePlayer?: {
    summonerName?: string;
    championName?: string;
    level?: number;
    currentGold?: number;
    championStats?: Record<string, number>;
    summonerSpells?: Array<Record<string, string>>;
    fullRunes?: Array<Record<string, string | number>>;
  };
  players?: Array<{
    summonerName?: string;
    championName?: string;
    team?: string;
    position?: string;
    level?: number;
    isBot?: boolean;
    isDead?: boolean;
    items?: Array<{ itemID?: number; id?: number; count?: number; slot?: number; displayName?: string; price?: number }>;
    scores?: {
      kills?: number;
      deaths?: number;
      assists?: number;
      creepScore?: number;
      wardScore?: number;
    };
    summonerSpells?: Array<Record<string, string>>;
  }>;
  events?: Array<{ eventId?: number; eventName?: string; eventTime?: number }>;
  detail?: string;
}

export interface LCUOverview {
  status: LCUStatus;
  health: LCUHealth;
  qol?: QoLState | null;
  gameflowSession?: LCUGameflowSession;
  gameflowSessionAvailable?: boolean;
  activeGame?: GameClientData;
  activeGameAvailable?: boolean;
}

export function fetchLCUOverview(signal?: AbortSignal): Promise<LCUOverview> {
  return fetch('/api/lcu/overview', {
    signal,
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' },
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()) || 'League Client overview is unavailable');
    return response.json();
  });
}

export function fetchActiveGame(): Promise<GameClientData> {
  return fetch('/api/lcu/active-game', { cache: 'no-store', headers: { 'Cache-Control': 'no-cache' } }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()) || 'Live game data is unavailable');
    return response.json();
  });
}

export function fetchQoLPreferences(): Promise<QoLPreferences> {
  return fetch('/api/qol/preferences').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Failed to load QoL preferences');
    return r.json();
  });
}

export function saveQoLPreferences(preferences: Partial<QoLPreferences>): Promise<QoLPreferences> {
  return fetch('/api/qol/preferences', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(preferences),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Failed to save QoL preferences');
    return r.json();
  });
}

export function fetchQoLState(): Promise<QoLState> {
  return fetch('/api/qol/state').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'League client is not connected');
    return r.json();
  });
}

export function setLCUAvailability(availability: string): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/availability', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ availability }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League presence is unavailable');
    return response.json();
  });
}

export function setLCUStatusMessage(message: string): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/status-message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'League status message is unavailable');
    return response.json();
  });
}

export function fetchGameflowPhase(): Promise<string> {
  return fetch('/api/lcu/gameflow-phase').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Gameflow phase is unavailable');
    const value = await r.json();
    return String((value as { phase?: string }).phase || '');
  });
}

export interface LCUAvailableQueue {
  id: number;
  name: string;
  gameMode?: string;
  category?: string;
  mapId?: number;
}

export function fetchLCUAvailableQueues(): Promise<LCUAvailableQueue[]> {
  return fetch('/api/lcu/available-queues').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'Game modes are unavailable');
    const value = await r.json();
    return Array.isArray(value) ? value : [];
  });
}

export interface LCULobby {
  canStartActivity?: boolean;
  isCustom?: boolean;
  customGameLobby?: unknown;
  gameConfig?: { queueId?: number; mapId?: number; gameMode?: string; isCustom?: boolean };
  localMember?: { isLeader?: boolean; allowedStartActivity?: boolean };
  phase?: string;
}

export function fetchLCULobby(): Promise<LCULobby | null> {
  return fetch('/api/lcu/lobby').then(async (r) => {
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Lobby is unavailable');
    return r.json() as Promise<LCULobby>;
  });
}

export function createLCULobby(queueId: number, meta?: { category?: string; gameMode?: string; queueName?: string; mapId?: number }): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/create-lobby', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queueId, category: meta?.category, gameMode: meta?.gameMode, queueName: meta?.queueName, mapId: meta?.mapId }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'League rejected the new lobby');
    return r.json();
  });
}

export function createCustomLobby(queue: { id: number; category?: string; gameMode?: string; name?: string; mapId?: number }): Promise<{ ok: boolean }> {
  return createLCULobby(queue.id, { category: queue.category, gameMode: queue.gameMode, queueName: queue.name, mapId: queue.mapId });
}

export function createPracticeToolLobby(): Promise<{ ok: boolean }> {
  return fetch('/api/lcu/create-lobby', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ practiceTool: true }),
  }).then(async (r) => {
    if (!r.ok) throw new Error((await r.text()).trim() || 'League rejected the Practice Tool lobby');
    return r.json();
  });
}

export function fetchLCUChampSelect(): Promise<unknown> {
  return fetch('/api/lcu/champ-select').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Champion Select is not active');
    return r.json();
  });
}

async function fetchLCUChampSelectSwaps(path: string): Promise<Record<string, unknown>[]> {
  const response = await fetch(path);
  if (!response.ok) throw new Error((await response.text()) || 'Champion-select swaps are unavailable');
  const value = await response.json();
  return Array.isArray(value) ? value : [];
}

export function fetchLCUChampSelectPickOrderSwaps(): Promise<Record<string, unknown>[]> {
  return fetchLCUChampSelectSwaps('/api/lcu/champ-select/pick-order-swaps');
}

export function fetchLCUChampSelectPositionSwaps(): Promise<Record<string, unknown>[]> {
  return fetchLCUChampSelectSwaps('/api/lcu/champ-select/position-swaps');
}

async function champSelectMutation<T = { ok: boolean }>(path: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.text()).trim() || 'League rejected the champion-select action');
  return response.json() as Promise<T>;
}

export function fetchLCUChampSelectPickable(): Promise<number[]> {
  return fetch('/api/lcu/champ-select/pickable').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Pickable champions are unavailable');
    return r.json();
  });
}

export function fetchLCUChampSelectBannable(): Promise<number[]> {
  return fetch('/api/lcu/champ-select/bannable').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Bannable champions are unavailable');
    return r.json();
  });
}

export function fetchLCUChampSelectSkins(): Promise<Record<string, unknown>[]> {
  return fetch('/api/lcu/champ-select/skins').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Champion-select skins are unavailable');
    const value = await r.json();
    return Array.isArray(value) ? value : [];
  });
}

export function submitLCUChampSelectAction(actionId: number, championId: number, completed = false): Promise<{ ok: boolean; completed: boolean }> {
  return champSelectMutation('/api/lcu/champ-select/action', 'POST', { actionId, championId, completed });
}

export function updateLCUChampSelectSelection(selection: { spell1Id?: number; spell2Id?: number; selectedSkinId?: number }): Promise<{ ok: boolean }> {
  return champSelectMutation('/api/lcu/champ-select/selection', 'PATCH', selection);
}

export function rerollLCUChampSelect(): Promise<{ ok: boolean }> {
  return champSelectMutation('/api/lcu/champ-select/reroll', 'POST');
}

export function swapLCUChampSelectBench(championId: number): Promise<{ ok: boolean }> {
  return champSelectMutation('/api/lcu/champ-select/bench/swap', 'POST', { championId });
}

export type ChampSelectSwapAction = 'request' | 'accept' | 'cancel' | 'decline';

export function mutateLCUChampSelectSwap(kind: 'pick-order' | 'position', id: number, action: ChampSelectSwapAction): Promise<{ ok: boolean }> {
  return champSelectMutation(`/api/lcu/champ-select/${kind}-swap`, 'POST', { id, action });
}

export interface LCURunePage {
  id: number;
  name: string;
  isEditable?: boolean;
  isActive?: boolean;
  current?: boolean;
  isTemporary?: boolean;
  order?: number;
  primaryStyleId: number;
  subStyleId: number;
  selectedPerkIds: number[];
}

export interface LCURunePerk {
  id: number;
  name: string;
  shortDesc?: string;
  longDesc?: string;
  iconPath?: string;
  styleId?: number;
  slotType?: string;
}

export interface LCURuneSlot {
  type: string;
  slotLabel?: string;
  perks: number[];
}

export interface LCURuneStyle {
  id: number;
  name: string;
  iconPath?: string;
  allowedSubStyles?: number[];
  slots: LCURuneSlot[];
}

export interface LCURuneCatalog {
  perks: LCURunePerk[];
  styles: { styles: LCURuneStyle[] };
}

function normalizeRunePages(value: unknown): LCURunePage[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Map(
    (value as LCURunePage[])
      .filter((page) => Number.isSafeInteger(page.id) && page.id > 0 && page.id !== 0xffffffff)
      .map((page) => [page.id, page]),
  ).values());
}

export function fetchLCURunePages(): Promise<LCURunePage[]> {
  return fetch('/api/lcu/champ-select/runes').then(async (r) => {
    if (!r.ok) throw new Error((await r.text()) || 'Rune pages are unavailable');
    const value = await r.json();
    return normalizeRunePages(value);
  });
}

export function fetchLCURuneCatalog(): Promise<LCURuneCatalog> {
  return fetchCachedJSON<Partial<LCURuneCatalog>>('/api/lcu/champ-select/runes/catalog', 60 * 60 * 1000).then((value) => ({
    perks: Array.isArray(value.perks) ? value.perks : [],
    styles: value.styles && Array.isArray(value.styles.styles) ? value.styles : { styles: [] },
  }));
}

export function selectLCURunePage(pageId: number): Promise<{ ok: boolean }> {
  return champSelectMutation('/api/lcu/champ-select/runes/select', 'POST', { pageId });
}

export function createLCURunePage(page: Partial<LCURunePage>): Promise<LCURunePage> {
  return champSelectMutation<LCURunePage>('/api/lcu/champ-select/runes/page', 'POST', page);
}

export function updateLCURunePage(page: Pick<LCURunePage, 'id' | 'name' | 'primaryStyleId' | 'subStyleId' | 'selectedPerkIds'>): Promise<{ ok: boolean }> {
  return champSelectMutation('/api/lcu/champ-select/runes/page', 'PUT', page);
}

export function deleteLCURunePage(pageId: number): Promise<{ ok: boolean }> {
  return champSelectMutation('/api/lcu/champ-select/runes/page', 'DELETE', { id: pageId });
}


export interface PreparationPreset {
  id: string;
  name: string;
  accountKey: string;
  championId?: number;
  queueFamily?: string;
  role?: string;
  runePageId?: number;
  fallbackRunePageId?: number;
  spell1Id?: number;
  spell2Id?: number;
  itemIds?: number[];
  itemSetId?: string;
}

export function fetchPreparationPresets(): Promise<PreparationPreset[]> {
  return fetch('/api/lcu/preparation-presets', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Preparation presets are unavailable');
    const body = await response.json(); return Array.isArray(body) ? body : [];
  });
}

export function applyPreparationPreset(id: string, previewId: string): Promise<{ ok: boolean; partial?: boolean; preset: PreparationPreset; results: Record<string, string> }> {
  return fetch('/api/lcu/preparation-presets/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, previewId }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not apply preparation preset');
    return response.json();
  });
}
export function previewPreparationPreset(id: string): Promise<{ previewId: string; current: { gameflowPhase?: string }; proposed: PreparationPreset; expiresAt: string; requiresConfirmation: boolean }> {
  return fetch('/api/lcu/preparation-presets/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Could not preview preparation preset'); return response.json(); });
}
export function savePreparationPreset(preset: Omit<PreparationPreset, 'accountKey' | 'id'> & { id?: string }): Promise<PreparationPreset> {
  return fetch('/api/lcu/preparation-presets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(preset) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not save preparation preset');
    return response.json();
  });
}
export function deletePreparationPreset(id: string): Promise<void> {
  return fetch(`/api/lcu/preparation-presets?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Could not delete preparation preset'); });
}

export interface LobbyPreset { id: string; name: string; queueId: number; queueName?: string; firstRole?: string; secondRole?: string; mapId?: number; gameMode?: string }

export function fetchLobbyPresets(): Promise<LobbyPreset[]> {
  return fetch('/api/lcu/lobby-presets', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Lobby presets are unavailable');
    const body = await response.json(); return Array.isArray(body) ? body : [];
  });
}

export function applyLobbyPreset(id: string, previewId: string): Promise<{ ok: boolean; partial?: boolean; preset: LobbyPreset; results: Record<string, string> }> {
  return fetch('/api/lcu/lobby-presets/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, previewId }) }).then(async (response) => {
    if (!response.ok) throw new Error((await response.text()).trim() || 'Could not apply lobby preset');
    return response.json();
  });
}
export function previewLobbyPreset(id: string): Promise<{ previewId: string; current: unknown; proposed: LobbyPreset; expiresAt: string; requiresConfirmation: boolean }> {
  return fetch('/api/lcu/lobby-presets/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Could not preview lobby preset'); return response.json(); });
}
export function saveLobbyPreset(preset: Omit<LobbyPreset, 'id'> & { id?: string }): Promise<LobbyPreset> {
  return fetch('/api/lcu/lobby-presets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(preset) }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Could not save lobby preset'); return response.json(); });
}
export function deleteLobbyPreset(id: string): Promise<void> {
  return fetch(`/api/lcu/lobby-presets?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).then(async (response) => { if (!response.ok) throw new Error((await response.text()).trim() || 'Could not delete lobby preset'); });
}

export interface LCUChampionSwap { id: number; cellId: number; state: string }
export interface OngoingSwap {
  id: number;
  state: string;
  initiatedByLocalPlayer: boolean;
  otherSummonerIndex?: number;
  requesterChampionId?: number;
  requesterChampionName?: string;
  responderChampionName?: string;
  requesterIndex?: number;
  responderIndex?: number;
  requesterPosition?: string;
  responderPosition?: string;
  type?: string;
}


export function fetchLCUChampSelectChampionSwaps(): Promise<LCUChampionSwap[]> {
  return expansionJSON<LCUChampionSwap[]>('/api/lcu/champ-select/champion-swaps');
}

export function mutateLCUChampSelectChampionSwap(id: number, action: ChampSelectSwapAction): Promise<LCUChampionSwap | { ok: boolean }> {
  return expansionJSON(`/api/lcu/champ-select/champion-swaps`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action }) });
}

export function fetchLCUChampSelectOngoingSwaps(): Promise<{ champion: OngoingSwap | null; pickOrder: OngoingSwap | null; position: OngoingSwap | null }> {
  return expansionJSON('/api/lcu/champ-select/ongoing-swaps');
}

export function clearLCUChampSelectOngoingSwap(kind: 'champion' | 'pickOrder' | 'position', id: number): Promise<{ ok: boolean }> {
  return expansionJSON('/api/lcu/champ-select/ongoing-swap/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, id }) });
}

export interface MatchmakingDiagnostics {
  queueId: number;
  inQueue: boolean;
  state: string;
  elapsedSeconds: number;
  estimatedSeconds: number;
  readyCheck: { state: string; playerResponse: string; timerSeconds: number } | null;
  errors: Array<{ id: number; type: string; message: string; penalizedSummonerId: number | null; penaltySeconds: number }>;
  lowPriority: { penalizedSummonerIds: number[]; penaltySeconds: number; reason: string } | null;
}

export function fetchLCUMatchmakingDiagnostics(): Promise<MatchmakingDiagnostics> { return expansionJSON('/api/lcu/matchmaking/status'); }
export interface LeaverRestrictionStatus {
  notifications: Array<{ id: number; type: string; punishedGamesRemaining: number; lockoutRemainingMs: number }>;
  ranked: { needsAck: boolean; punishedGamesRemaining: number } | null;
}
export function fetchLCULeaverRestrictions(): Promise<LeaverRestrictionStatus> { return expansionJSON('/api/lcu/matchmaking/restrictions'); }
export function fetchLCUSpectatorConfig(): Promise<{ isEnabled: boolean; spectatableQueues: number[] }> { return expansionJSON('/api/lcu/spectator/config'); }
export function launchLCUSpectator(puuid: string): Promise<{ available: boolean; launched: boolean; reason?: string; queueType?: string }> { return expansionJSON('/api/lcu/spectator/launch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ puuid }) }); }
export function dismissLCULeaverNotification(id: number): Promise<{ ok: boolean }> { return expansionJSON('/api/lcu/matchmaking/restrictions/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); }

export interface CustomGamesDirectory {
  availability: string;
  countdownMs: number;
  games: Array<{ id: number; name: string; owner: string; gameType: string; mapId: number; passwordRequired: boolean; players: { filled: number; maximum: number }; spectators: { filled: number; maximum: number }; spectatorPolicy: string }>;
  invitations: Array<{ id: string; type: string; senderPuuid: string; senderName: string; canAccept: boolean; restrictions: string[]; state: string; receivedAt: string }>;
  warnings?: string[];
}
export function fetchLCUCustomGames(): Promise<CustomGamesDirectory> { return expansionJSON('/api/lcu/custom-games'); }
export function refreshLCUCustomGames(): Promise<CustomGamesDirectory> { return expansionJSON('/api/lcu/custom-games/refresh', { method: 'POST' }); }
export function actOnLCULobbyInvitation(invitationId: string, action: 'accept' | 'decline'): Promise<{ ok: boolean }> { return expansionJSON('/api/lcu/lobby-invitations/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ invitationId, action }) }); }
