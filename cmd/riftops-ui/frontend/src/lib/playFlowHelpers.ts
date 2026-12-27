import { createLCULobby, createPracticeToolLobby } from '../api';
import type { LCUAvailableQueue, LCULobby } from '../api';
import type { DraftTimingMode } from './champSelectFlow';
import { PRACTICE_TOOL_QUEUE_ID } from './playFlowQueue';

export type TimingMode = DraftTimingMode;

export const OFFLINE_FALLBACK_QUEUES: LCUAvailableQueue[] = [
  { id: 420, name: 'Ranked Solo/Duo', category: 'PvP', gameMode: 'CLASSIC', mapId: 11 },
  { id: 440, name: 'Ranked Flex', category: 'PvP', gameMode: 'CLASSIC', mapId: 11 },
  { id: 400, name: 'Normal Draft', category: 'PvP', gameMode: 'CLASSIC', mapId: 11 },
  { id: 490, name: 'Swiftplay / Quickplay', category: 'PvP', gameMode: 'SWIFTPLAY', mapId: 11 },
  { id: 450, name: 'ARAM', category: 'PvP', gameMode: 'ARAM', mapId: 12 },
  { id: 1700, name: 'Arena', category: 'PvP', gameMode: 'CHERRY', mapId: 30 },
];

export const ROLE_OPTIONS: Array<[string, string]> = [
  ['TOP', 'Top'], ['JUNGLE', 'Jungle'], ['MIDDLE', 'Mid'], ['BOTTOM', 'Bot'], ['UTILITY', 'Support'], ['FILL', 'Fill'],
];

const ROLELESS_QUEUES = new Set([450, 720, 1700, 1710, 1750, 2400, 2450, 3140, 3200, 3210, 3220, 3230, 3270]);
export function isRolelessQueue(queueId: number): boolean {
  return ROLELESS_QUEUES.has(queueId);
}

export function isPracticeQueue(queueId: number): boolean {
  return queueId === PRACTICE_TOOL_QUEUE_ID;
}

export function isARAMQueue(queue: LCUAvailableQueue | number | null | undefined): boolean {
  const aramQueueIds = new Set([450, 720, 2400, 3200, 3210, 3220, 3230, 3270]);
  if (typeof queue === 'number') return aramQueueIds.has(queue);
  if (!queue) return false;
  const mode = String(queue.gameMode || '').trim().toUpperCase();
  const name = String(queue.name || '').trim().toUpperCase();
  return aramQueueIds.has(Number(queue.id)) || Number(queue.mapId) === 12 || mode === 'ARAM' || mode === 'KIWI' || /\bARAM\b/.test(name);
}

export function findQueue(queueId: number, queues: LCUAvailableQueue[]): LCUAvailableQueue | undefined {
  return queues.find((queue) => queue.id === queueId);
}

export function lobbyIsCustom(lobby: LCULobby | null): boolean {
  const queueID = Number(lobby?.gameConfig?.queueId || 0);
  return Boolean(lobby?.isCustom || lobby?.gameConfig?.isCustom || lobby?.customGameLobby || queueID === PRACTICE_TOOL_QUEUE_ID || String(lobby?.gameConfig?.gameMode || '').toUpperCase() === 'PRACTICETOOL');
}

export function createConfiguredLobby(queueID: number, queues: LCUAvailableQueue[]): Promise<unknown> {
  if (isPracticeQueue(queueID)) return createPracticeToolLobby();
  const queue = findQueue(queueID, queues);
  if (queue && String(queue.category || '').trim().toLowerCase() === 'custom') {
    return createLCULobby(queueID, { category: queue.category, gameMode: queue.gameMode, queueName: queue.name, mapId: queue.mapId });
  }
  return createLCULobby(queueID);
}

export function queueLabel(queue: LCUAvailableQueue): string {
  const raw = String(queue.name || queue.gameMode || '').replace(/ games?$/i, '').replace(/\s+/g, ' ').trim();
  return raw || `Queue ${queue.id}`;
}

export function roleLabel(role: string): string {
  return ROLE_OPTIONS.find(([value]) => value === role)?.[1] || role;
}

export type QueueGroupKey = 'ranked' | 'standard' | 'special' | 'bots' | 'practice';

export const QUEUE_GROUP_META: Record<QueueGroupKey, { label: string; detail: string }> = {
  ranked: { label: 'Ranked', detail: 'Competitive matchmaking' },
  standard: { label: 'Standard', detail: 'Classic lane-based queues' },
  special: { label: 'Special modes', detail: 'ARAM, Arena, and rotating modes' },
  bots: { label: 'Co-op vs AI', detail: 'Practice against bots' },
  practice: { label: 'Practice & custom', detail: 'Private lobbies and testing' },
};

const QUEUE_GROUP_ORDER: QueueGroupKey[] = ['ranked', 'standard', 'special', 'bots', 'practice'];
const HIDDEN_QUEUE_TEXT = /\b(tutorial|sandbox|debug|placeholder|unknown|spectator|replay|deprecated)\b/i;

function normalizedQueueText(queue: LCUAvailableQueue): string {
  return `${queueLabel(queue)} ${String(queue.gameMode || '')} ${String(queue.category || '')}`.replace(/\s+/g, ' ').trim();
}

function isSelectableQueue(queue: LCUAvailableQueue): boolean {
  const id = Number(queue.id);
  const label = queueLabel(queue).trim();
  if (!Number.isSafeInteger(id) || id <= 0 || !label || /^queue\s+\d+$/i.test(label)) return false;
  return !HIDDEN_QUEUE_TEXT.test(normalizedQueueText(queue));
}

function queueGroupKey(queue: LCUAvailableQueue): QueueGroupKey {
  const text = normalizedQueueText(queue).toLowerCase();
  const category = String(queue.category || '').toLowerCase();
  if (queue.id === PRACTICE_TOOL_QUEUE_ID || category.includes('custom') || category.includes('training') || /\bpractice\b|\bcustom\b/.test(text)) return 'practice';
  if (/\brank|solo|flex|competitive/.test(text)) return 'ranked';
  if (/\baram|arena|cherry|howling abyss|swiftplay|urf|one for all|nexus blitz|special/.test(text)) return 'special';
  if (/\bbot|versus ai|vs ai|co-?op/.test(text)) return 'bots';
  return 'standard';
}

function queueMapLabel(queue: LCUAvailableQueue): string {
  if (Number(queue.mapId) === 11) return "Summoner's Rift";
  if (Number(queue.mapId) === 12) return 'Howling Abyss';
  if (Number(queue.mapId) === 30 || /arena|cherry/i.test(normalizedQueueText(queue))) return 'Arena';
  return '';
}

export function queueDetail(queue: LCUAvailableQueue): string {
  if (queue.id === PRACTICE_TOOL_QUEUE_ID) return 'Private practice lobby · safe for testing';
  if (String(queue.category || '').toLowerCase().includes('custom')) return 'Custom lobby · start when ready';
  const map = queueMapLabel(queue);
  if (isRolelessQueue(queue.id)) return map ? `${map} · lane selection not used` : 'Lane selection not used';
  return map ? `${map} · choose your lanes` : 'Matchmaking · choose your lanes';
}

export function sortQueues(queues: LCUAvailableQueue[]): LCUAvailableQueue[] {
  const unique = new Map<number, LCUAvailableQueue>();
  queues.filter(isSelectableQueue).forEach((queue) => {
    const id = Number(queue.id);
    if (!unique.has(id)) unique.set(id, { ...queue, id });
  });
  return Array.from(unique.values()).sort((a, b) => {
    const groupA = QUEUE_GROUP_ORDER.indexOf(queueGroupKey(a));
    const groupB = QUEUE_GROUP_ORDER.indexOf(queueGroupKey(b));
    if (groupA !== groupB) return groupA - groupB;
    return queueLabel(a).localeCompare(queueLabel(b));
  });
}

export function groupedQueues(queues: LCUAvailableQueue[]): Array<{ key: QueueGroupKey; queues: LCUAvailableQueue[] }> {
  const groups = new Map<QueueGroupKey, LCUAvailableQueue[]>();
  sortQueues(queues).forEach((queue) => {
    const key = queueGroupKey(queue);
    const group = groups.get(key) || [];
    group.push(queue);
    groups.set(key, group);
  });
  return QUEUE_GROUP_ORDER
    .filter((key) => groups.has(key))
    .map((key) => ({ key, queues: groups.get(key) || [] }));
}
