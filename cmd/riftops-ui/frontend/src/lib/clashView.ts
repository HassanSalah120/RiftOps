import type { ClashMatch, ClashView } from '../api';

const LANES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;

export function laneLabel(position: string): string {
  switch (position) {
    case 'TOP': return 'Top';
    case 'JUNGLE': return 'Jungle';
    case 'MIDDLE': return 'Mid';
    case 'BOTTOM': return 'Bot';
    case 'UTILITY': return 'Support';
    default: return position;
  }
}

export function clashHeadline(view: ClashView): string {
  const phase = String(view.phase || '').replace(/[\s_-]/g, '').toLowerCase();
  if (phase === 'champselect') return 'Champion select';
  if (phase === 'gamestart' || phase === 'inprogress') return 'Clash in game';
  if (view.current?.gameStarted || view.current?.status === 'STARTED') return 'Clash game starting';
  if (view.current?.opponentAssigned) return 'Waiting for opponent';
  if (view.state === 'SCOUTING') return 'Clash scouting';
  if (view.state) return `Clash ${view.state.replace(/[_-]+/g, ' ').trim().toLowerCase()}`;
  if (view.restricted) return 'Clash lock';
  return 'Clash';
}

export function clashDetail(view: ClashView): string {
  const parts: string[] = [];
  if (view.current) {
    parts.push(`${view.current.loserBracket ? 'Losers round' : 'Round'} ${view.current.round}`);
    if (view.current.highestPlace && view.current.lowestPlace) {
      parts.push(view.current.highestPlace === view.current.lowestPlace
        ? `place ${view.current.highestPlace}`
        : `places ${view.current.highestPlace}–${view.current.lowestPlace}`);
    }
  }
  parts.push(`${view.wins}-${view.losses}`);
  if (view.tier) parts.push(`Tier ${view.tier}`);
  if (view.current?.opponentAssigned) parts.push(view.current.opponentTag ? `vs ${view.current.opponentTag}` : 'Opponent assigned');
  else if (view.current) parts.push('Opponent not assigned');
  return parts.join(' · ');
}

export function clashRosterWarning(view: ClashView): string {
  const roster = view.roster || [];
  if (roster.length === 0) return '';
  const present = new Set(roster.map((slot) => slot.position));
  const missing = LANES.filter((lane) => !present.has(lane));
  if (missing.length) return `Missing ${missing.map(laneLabel).join(', ')}.`;
  const waiting = roster.filter((slot) => slot.state && slot.state !== 'READY');
  if (waiting.length) return `${waiting.map((slot) => laneLabel(slot.position)).join(', ')} still not ready.`;
  return '';
}

export function clashRewardLine(view: ClashView): string {
  const rewards = view.rewards || { seasonVp: 0, themeVp: 0 };
  const parts: string[] = [];
  if (rewards.seasonVp > 0) parts.push(`Season ${rewards.seasonVp} VP`);
  if (rewards.themeVp > 0) parts.push(`Theme ${rewards.themeVp} VP`);
  const kinds = (rewards.kinds || []).map((kind) => (kind === 'TROPHY' ? 'Trophy' : kind));
  if (kinds.length) parts.push(kinds.join(', '));
  return parts.join(' · ');
}

export function clashCupLine(cup: { endTimeMs: number; tier: number; wins: number; games: number }): string {
  const date = new Date(cup.endTimeMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return `${date} · Tier ${cup.tier} · ${cup.wins}-${Math.max(0, cup.games - cup.wins)}`;
}

export function clashResult(match: ClashMatch): string {
  if (match.win === true) return 'Win';
  if (match.win === false) return 'Loss';
  if (match.status === 'UPCOMING') return 'Upcoming';
  if (match.status === 'STARTED') return 'Started';
  return match.status || 'Pending';
}
