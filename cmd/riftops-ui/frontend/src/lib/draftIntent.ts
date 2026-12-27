import type { DraftEvent } from '../types';

export type DraftMode = 'rift' | 'aram' | 'arena';

export interface DraftIntentInput {
  mode: DraftMode;
  autoPick: boolean;
  autoBan: boolean;
  pickNames: string[];
  banNames: string[];
  roleAware: boolean;
}

export interface DraftIntent {
  pickTitle: string;
  pickDetail: string;
  banTitle: string;
  banDetail: string;
  showBanSwitch: boolean;
}

function named(names: string[]): { first: string; next: string } {
  return { first: names.find((name) => name.trim()) || '', next: names.filter((name) => name.trim())[1] || '' };
}

function describePick(input: DraftIntentInput): Pick<DraftIntent, 'pickTitle' | 'pickDetail'> {
  if (!input.autoPick) {
    if (input.mode === 'arena') {
      return { pickTitle: 'You choose', pickDetail: 'Auto-pick is off. RiftOps will not lock Bravery or any champion.' };
    }
    if (input.mode === 'aram') {
      return { pickTitle: 'You choose', pickDetail: 'Auto-pick is off. RiftOps will not swap your champion.' };
    }
    return { pickTitle: 'You choose', pickDetail: 'Auto-pick is off. RiftOps will not lock a champion.' };
  }

  const { first, next } = named(input.pickNames);
  if (input.mode === 'arena') {
    if (!first) return { pickTitle: 'You choose', pickDetail: 'Auto-pick is on, and the Arena list is empty.' };
    return {
      pickTitle: `RiftOps locks ${first}`,
      pickDetail: next ? `Then ${next} if that is unavailable. Auto-pick is on.` : 'Auto-pick is on.',
    };
  }
  if (input.mode === 'aram') {
    if (!first) return { pickTitle: 'You keep League’s champion', pickDetail: 'Auto-pick is on, and the ARAM list is empty.' };
    return {
      pickTitle: `RiftOps locks ${first}`,
      pickDetail: next ? `Then ${next} from cards or the bench. Rerolls stay yours.` : 'From cards or the bench. Rerolls stay yours.',
    };
  }
  if (input.roleAware) {
    const fallback = first ? (next ? `An empty lane uses ${first}, then ${next}.` : `An empty lane uses ${first}.`) : 'Set a champion in Draft rules.';
    return { pickTitle: 'RiftOps locks the lane plan', pickDetail: `${fallback} Auto-pick is on.` };
  }
  if (!first) return { pickTitle: 'You choose', pickDetail: 'Auto-pick is on, but no champion is saved.' };
  return {
    pickTitle: `RiftOps locks ${first}`,
    pickDetail: next ? `Then ${next} if ${first} is taken. Auto-pick is on.` : 'Auto-pick is on.',
  };
}

function describeBan(input: DraftIntentInput): Pick<DraftIntent, 'banTitle' | 'banDetail' | 'showBanSwitch'> {
  if (input.mode === 'aram') {
    return { banTitle: 'No ban', banDetail: 'This mode has no ban turn.', showBanSwitch: false };
  }
  if (!input.autoBan) {
    return { banTitle: 'You ban', banDetail: 'Auto-ban is off. RiftOps will not ban.', showBanSwitch: true };
  }
  const { first, next } = named(input.banNames);
  if (!first) {
    return { banTitle: 'You ban', banDetail: 'Auto-ban is on, but no ban champion is saved.', showBanSwitch: true };
  }
  return {
    banTitle: `RiftOps bans ${first}`,
    banDetail: next ? `Then ${next} if ${first} is gone. Auto-ban is on.` : 'Auto-ban is on.',
    showBanSwitch: true,
  };
}

export function draftIntent(input: DraftIntentInput): DraftIntent {
  return { ...describePick(input), ...describeBan(input) };
}

export function draftActionLine(event: DraftEvent, label: (id?: number) => string): string {
  const kind = event.actionType === 'ban' ? 'ban' : event.actionType === 'pick' ? 'pick' : '';
  if (!kind) return '';
  const name = label(event.championId).trim() || 'a champion';
  if (event.type === 'lock-confirmed') return kind === 'ban' ? `RiftOps banned ${name}.` : `RiftOps locked ${name}.`;
  if (event.type === 'failed-or-blocked' && event.outcome === 'blocked') {
    return kind === 'ban' ? 'RiftOps left the ban to you.' : 'RiftOps left the pick to you.';
  }
  if (event.type === 'failed-or-blocked') return kind === 'ban' ? 'The ban did not go through.' : 'The pick did not go through.';
  if (event.type === 'manual-intervention') return kind === 'ban' ? 'You took over the ban.' : 'You took over the pick.';
  if (event.type === 'confirmation-timeout') return kind === 'ban' ? 'The ban lock timed out.' : 'The pick lock timed out.';
  if (event.type === 'action-detected') return kind === 'ban' ? 'The ban turn is open.' : 'The pick turn is open.';
  return '';
}

export function draftActionSummary(events: DraftEvent[], label: (id?: number) => string, source: 'live' | 'previous'): { headline: string; detail: string } {
  if (events.length === 0) {
    return {
      headline: 'No pick or ban has run yet.',
      detail: 'When champion select opens, each step RiftOps sends appears here.',
    };
  }
  let ban = '';
  let pick = '';
  for (const event of events) {
    const line = draftActionLine(event, label);
    if (!line) continue;
    if (event.actionType === 'ban') ban = line;
    if (event.actionType === 'pick') pick = line;
  }
  const body = [ban, pick].filter(Boolean).join(' ');
  const headline = body
    ? (source === 'previous' ? `Last champion select. ${body}` : body)
    : 'Champion select started.';
  return {
    headline,
    detail: 'A champion that locks in League with no Locked step was chosen outside RiftOps.',
  };
}
