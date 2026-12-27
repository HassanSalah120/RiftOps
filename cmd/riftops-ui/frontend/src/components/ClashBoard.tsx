import { useEffect, useState } from 'react';
import {
  clashHeadline,
  clashResult,
  clashRosterWarning,
  laneLabel,
} from '../lib/clashView';
import { useClashView } from '../hooks/useClashView';
import '../styles/clashBoard.css';

function ticketLabel(ticket: string): string {
  if (ticket === 'PREMIUM') return 'Premium';
  if (ticket === 'BASIC') return '';
  return ticket;
}

function placeLabel(highest?: number, lowest?: number): string {
  if (!highest || !lowest) return '';
  return highest === lowest ? String(highest) : `${highest}–${lowest}`;
}

function rewardMarks(kinds: string[] | undefined): string[] {
  const marks: string[] = [];
  for (const kind of kinds || []) {
    const token = kind.toLowerCase();
    const mark = token.includes('trophy') ? 'Trophy' : token.includes('frame') ? 'Frame' : '';
    if (mark && !marks.includes(mark)) marks.push(mark);
  }
  return marks;
}

function cupWhen(endTimeMs: number): string {
  return new Date(endTimeMs).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

export default function ClashBoard() {
  const view = useClashView();
  const [names, setNames] = useState<Record<number, string>>({});
  useEffect(() => {
    if (!view?.active) return;
    let stopped = false;
    fetch('/lol-game-data/assets/v1/champion-summary.json')
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => {
        if (stopped || !Array.isArray(data)) return;
        const map: Record<number, string> = {};
        for (const champion of data) map[Number(champion.id)] = String(champion.name || champion.alias || `Champion ${champion.id}`);
        setNames(map);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [view?.active]);

  if (!view?.active) return null;
  const hasMeaningfulClash = Boolean(
    view.current ||
    view.roster?.length ||
    view.completed?.length ||
    view.history?.length ||
    view.opponent?.champions?.length ||
    view.wins > 0 ||
    view.losses > 0 ||
    (view.rewards?.seasonVp ?? 0) > 0 ||
    (view.rewards?.themeVp ?? 0) > 0,
  );
  if (!hasMeaningfulClash) return null;
  const warning = clashRosterWarning(view);
  const champions = view.opponent?.champions || [];
  const lanesKnown = champions.some((champion) => champion.position);
  const phaseName = String(view.phase || '').replace(/[\s_-]/g, '').toLowerCase();
  const lanesPending = champions.length > 0 && !lanesKnown && phaseName !== 'champselect' && phaseName !== 'gamestart' && phaseName !== 'inprogress';
  const places = placeLabel(view.current?.highestPlace, view.current?.lowestPlace);
  const marks = rewardMarks(view.rewards?.kinds);
  const tickets = [...new Set((view.roster || []).map((slot) => ticketLabel(slot.ticket)).filter(Boolean))];
  return (
    <section className="clash-board" aria-label="Clash">
      <div className="clash-board__top">
        <h2>{clashHeadline(view)}</h2>
        <dl className="clash-board__facts">
          <div>
            <dt>Record</dt>
            <dd>{view.wins}–{view.losses}</dd>
          </div>
          {view.tier ? <div><dt>Tier</dt><dd>{view.tier}</dd></div> : null}
          {view.current ? <div><dt>{view.current.loserBracket ? 'Losers' : 'Round'}</dt><dd>{view.current.round}</dd></div> : null}
          {places ? <div><dt>Places</dt><dd>{places}</dd></div> : null}
          {view.current ? (
            <div>
              <dt>Opponent</dt>
              <dd>{view.current.opponentTag || (view.current.opponentAssigned ? 'Assigned' : 'Waiting')}</dd>
            </div>
          ) : null}
        </dl>
      </div>

      {!!view.roster?.length && (
        <div className="clash-board__roster">
          <div className="clash-board__lanes">
            {view.roster.map((slot) => {
              const note = slot.yours ? 'You' : slot.state && slot.state !== 'READY' ? 'Not ready' : '';
              return (
                <article key={slot.position} className={slot.yours ? 'is-yours' : note ? 'is-waiting' : ''}>
                  <strong>{laneLabel(slot.position)}</strong>
                  <small>{note}</small>
                </article>
              );
            })}
          </div>
          {(warning || tickets.length > 0) ? <p className={warning ? 'is-warning' : undefined}>{[warning, tickets.join(', ')].filter(Boolean).join(' ')}</p> : null}
        </div>
      )}

      {champions.length > 0 && (
        <div className="clash-board__scout">
          <div className="clash-board__scout-copy">
            <span>Last game</span>
            {lanesPending ? <small>Lanes arrive in champion select.</small> : null}
          </div>
          {champions.length > 0 && (
            <div className="clash-board__champs">
              {champions.map((champion) => (
                <figure key={`${champion.position}-${champion.championId}`}>
                  <img src={`/lol-game-data/assets/v1/champion-icons/${champion.championId}.png`} alt="" width="32" height="32" />
                  <figcaption>
                    <strong>{names[champion.championId] || `Champion ${champion.championId}`}</strong>
                    {champion.position ? <small>{laneLabel(champion.position)}</small> : null}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="clash-board__meta">
        {view.completed?.map((match) => (
          <span key={match.round} className={match.win ? 'is-win' : match.win === false ? 'is-loss' : ''}>
            {match.loserBracket ? 'Losers' : 'Round'} {match.round} {clashResult(match).toLowerCase()}
          </span>
        ))}
        {view.rewards?.seasonVp && view.rewards.seasonVp > 0 ? <span>{view.rewards.seasonVp.toLocaleString()} season VP</span> : null}
        {view.rewards?.themeVp && view.rewards.themeVp > 0 ? <span>{view.rewards.themeVp.toLocaleString()} theme VP</span> : null}
        {marks.map((mark) => <span key={mark}>{mark}</span>)}
      </div>

      {!!view.history?.length && (
        <ol className="clash-board__history">
          {view.history.map((cup) => (
            <li key={`${cup.endTimeMs}-${cup.tier}`}>
              <span>{cupWhen(cup.endTimeMs)}{cup.tier && cup.tier !== view.tier ? ` · Tier ${cup.tier}` : ''}</span>
              <strong>{cup.wins}–{Math.max(0, cup.games - cup.wins)}</strong>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
