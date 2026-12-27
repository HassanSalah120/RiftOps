import { useCallback, useEffect, useState } from 'react';
import { usePolling } from '../hooks/usePolling';
import { AlertTriangle, CheckCircle2, History, Lock, RefreshCw, Swords } from 'lucide-react';
import type { DraftEvent, DraftEventsSnapshot } from '../types';
import { fetchPlayFlowDraftEvents, ddChampionIcon } from '../api';
import type { DDChampion } from '../api';
import { draftActionSummary } from '../lib/draftIntent';
import { useLCUConnection } from '../context/lcuConnectionContext';

interface DraftExecutionMonitorProps {
  champions?: Record<number, DDChampion>;
  version?: string;
  className?: string;
  active?: boolean;
  phase?: string;
}

function championLabel(champions: Record<number, DDChampion>, id?: number) {
  if (id === -3) return 'Bravery';
  if (!id || id <= 0) return '';
  return champions[id]?.name || `Champion ${id}`;
}

function stepLabel(type: string, outcome = '') {
  switch (type) {
    case 'action-detected': return 'Turn opened';
    case 'candidate-selected': return 'Chose';
    case 'hover-attempt': return 'Hovering';
    case 'hover-confirmed': return 'Hovered';
    case 'lock-attempt': return 'Locking';
    case 'lock-confirmed': return 'Locked';
    case 'manual-intervention': return 'You took over';
    case 'confirmation-timeout': return 'Timed out';
    case 'failed-or-blocked': return outcome === 'blocked' ? 'Left to you' : 'Did not send';
    default: return 'Update';
  }
}

function outcomeLabel(outcome: string) {
  switch (outcome) {
    case 'confirmed': return 'Done';
    case 'blocked': return 'Left to you';
    case 'attempting': return 'Sending';
    case 'selected': return 'Chosen';
    case 'detected': return 'Open';
    case 'manual_override': return 'Yours';
    case 'failed':
    case 'error': return 'Failed';
    case 'timeout': return 'Timed out';
    case 'waiting': return 'Waiting';
    case 'sent': return 'Sent';
    default: return outcome ? outcome.replaceAll('_', ' ') : '';
  }
}

function formatTimestamp(iso: string) {
  try {
    const date = new Date(iso);
    return date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function DraftExecutionMonitor({
  champions = {},
  version = '',
  className = '',
  active = false,
  phase = '',
}: DraftExecutionMonitorProps) {
  const { pageVisible, connected } = useLCUConnection();
  const [snapshot, setSnapshot] = useState<DraftEventsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'auto' | 'live' | 'history'>('auto');

  const loadEvents = useCallback(async () => {
    try {
      setLoading(true);
      const data = await fetchPlayFlowDraftEvents();
      setSnapshot(data);
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load draft events');
    } finally {
      setLoading(false);
    }
  }, []);

  const pollMs = phase === 'ChampSelect' || active ? 1000 : 5000;
  useEffect(() => {
    if (!pageVisible) return;
    void loadEvents();
  }, [loadEvents, pageVisible]);
  usePolling(loadEvents, pollMs, pageVisible && (connected || active));

  const liveEvents = snapshot?.events || [];
  const archivedEvents = snapshot?.archivedEvents || [];
  const showingPrevious = activeTab === 'history' || (activeTab === 'auto' && liveEvents.length === 0 && archivedEvents.length > 0);
  const displayedEvents = showingPrevious ? archivedEvents : liveEvents;
  const label = (id?: number) => championLabel(champions, id);
  const summary = draftActionSummary(displayedEvents, label, showingPrevious ? 'previous' : 'live');

  return (
    <div className={`play-draft-log ${className}`}>
      <div className="play-draft-log__head">
        <div className="min-w-0">
          <p>Draft activity log</p>
          <h3>Live queue &amp; champion select actions</h3>
        </div>
        <div className="play-draft-log__tabs">
          <span className="play-draft-log__count">{displayedEvents.length} {displayedEvents.length === 1 ? 'step' : 'steps'}</span>
          <button type="button" aria-pressed={!showingPrevious} onClick={() => setActiveTab('live')}>
            <Swords size={13} /> This game
          </button>
          <button type="button" aria-pressed={showingPrevious} onClick={() => setActiveTab('history')}>
            <History size={13} /> Previous{archivedEvents.length > 0 ? ` · ${archivedEvents.length}` : ''}
          </button>
          <button type="button" className="play-draft-log__refresh" onClick={() => void loadEvents()} disabled={loading} aria-label="Refresh draft steps">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="play-draft-log__error">
          <AlertTriangle size={14} />
          <span>{error}</span>
        </div>
      )}

      {displayedEvents.length === 0 ? (
        <div
          className="px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 text-xs"
          role="status"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/10 grid place-items-center text-slate-300 shrink-0" aria-hidden="true">
              <Lock size={13} />
            </span>
            <div className="min-w-0 flex flex-wrap items-baseline gap-x-2">
              <strong className="text-slate-100 font-semibold">{summary.headline}</strong>
              <span className="text-slate-400 text-[11px] truncate">{summary.detail}</span>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
              connected
                ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                : 'bg-white/[0.04] border-white/10 text-slate-400'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.75)]' : 'bg-slate-500'}`} />
            {connected ? 'Listener Ready' : 'Client Offline'}
          </span>
        </div>
      ) : (
        <>
          <div className="play-draft-log__summary" role="status">
            <span className="play-draft-log__icon-well" aria-hidden="true">
              <CheckCircle2 size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <strong>{summary.headline}</strong>
              <small>{summary.detail}</small>
            </div>
          </div>

          <div className="play-draft-log__list" tabIndex={0} role="region" aria-label="Draft steps">
            {displayedEvents.slice().reverse().map((event, index) => (
              <DraftStep key={`${event.timestamp}-${event.type}-${index}`} event={event} champions={champions} version={version} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function DraftStep({ event, champions, version }: { event: DraftEvent; champions: Record<number, DDChampion>; version: string }) {
  const name = championLabel(champions, event.championId);
  const champ = event.championId && event.championId > 0 ? champions[event.championId] : undefined;
  return (
    <div className="play-draft-log__step">
      <span className="play-draft-log__time">{formatTimestamp(event.timestamp)}</span>
      <span className={`play-draft-log__step-label is-${event.type === 'lock-confirmed' ? 'locked' : event.outcome === 'blocked' ? 'skipped' : 'plain'}`}>
        {event.type === 'lock-confirmed' ? <CheckCircle2 size={12} /> : null}
        {stepLabel(event.type, event.outcome)}
      </span>
      {champ && version ? <img src={ddChampionIcon(version, champ.id)} alt="" /> : null}
      <span className="play-draft-log__step-copy">
        <strong>{event.actionType === 'ban' ? 'Ban' : event.actionType === 'pick' ? 'Pick' : 'Draft'}{name ? ` · ${name}` : ''}</strong>
        {event.reason ? <small>{event.reason}</small> : null}
      </span>
      <span className="play-draft-log__outcome">{outcomeLabel(event.outcome)}</span>
    </div>
  );
}
