import { useState } from 'react';
import { Ban, CheckCircle2, Clock3, Flame, Search, Shield, Sparkles, Swords, Trophy, X } from 'lucide-react';
import { ddChampionIcon } from '../api';
import type { ArenaPriorityItem, DDChampion, LCUAvailableQueue } from '../api';
import {
  OFFLINE_FALLBACK_QUEUES, QUEUE_GROUP_META, groupedQueues, queueDetail, queueLabel, sortQueues, type TimingMode,
} from '../lib/playFlowHelpers';
import { formatKnownQueue } from '../lib/liveSession';
import GlassSelect, { type GlassSelectOption } from './GlassSelect';

function queueGroupIcon(groupKey: string) {
  switch (groupKey) {
    case 'ranked':
      return { icon: <Trophy className="w-3.5 h-3.5 text-cyan-200" />, accent: '#22d3ee' };
    case 'aram':
      return { icon: <Flame className="w-3.5 h-3.5 text-[#38bdf8]" />, accent: '#38bdf8' };
    case 'arena':
      return { icon: <Sparkles className="w-3.5 h-3.5 text-cyan-300" />, accent: '#67e8f9' };
    case 'coop':
      return { icon: <Shield className="w-3.5 h-3.5 text-cyan-300" />, accent: '#22d3ee' };
    default:
      return { icon: <Swords className="w-3.5 h-3.5 text-[#9ba6b8]" />, accent: '#94a3b8' };
  }
}

export function QueuePicker({ value, queues, onChange, disabled = false, offline = false }: {
  value: number;
  queues: LCUAvailableQueue[];
  onChange: (queueId: number) => void;
  disabled?: boolean;
  offline?: boolean;
}) {
  const effectiveQueues = queues.length > 0 ? queues : OFFLINE_FALLBACK_QUEUES;
  const sorted = sortQueues(effectiveQueues);
  const grouped = groupedQueues(sorted);

  const options: GlassSelectOption[] = [
    {
      value: '0',
      label: 'Use current lobby',
      description: 'Keep League’s active lobby queue',
      accentColor: '#22d3ee',
      spanFull: true,
      icon: <CheckCircle2 className="w-3.5 h-3.5 text-cyan-300" />,
    },
    ...grouped.flatMap(({ key, queues: groupQueues }) => {
      const meta = QUEUE_GROUP_META[key];
      const visual = queueGroupIcon(key);
      return groupQueues.map((queue) => ({
        value: String(queue.id),
        label: queueLabel(queue),
        description: offline ? `${queueDetail(queue)} · pre-launch preset` : queueDetail(queue),
        group: meta.label,
        accentColor: visual.accent,
        icon: visual.icon,
      }));
    }),
  ];

  const hasSavedMissing = value > 0 && !sorted.some((q) => q.id === value);
  if (hasSavedMissing) {
    const knownName = formatKnownQueue(value);
    options.unshift({
      value: String(value),
      label: knownName || `Saved Queue #${value}`,
      description: 'Reconnect League to refresh modes',
      spanFull: true,
      icon: <Swords className="w-3.5 h-3.5 text-[#9ba6b8]" />,
    });
  }

  return (
    <GlassSelect
      variant="field"
      layout="grid"
      columns={2}
      searchable
      searchPlaceholder="Search queues (Ranked, ARAM, Arena…)"
      menuTitle={offline ? 'Pre-launch queue presets (League offline)' : 'Choose where to play'}
      ariaLabel="Available queues"
      minMenuWidth={420}
      disabled={disabled}
      value={String(value)}
      onChange={(val) => onChange(Number(val))}
      options={options}
    />
  );
}

export function ChampionPicker({ value, query, onQuery, onSelect, label, version, champions, kind = 'pick' }: {
  value: number;
  query: string;
  onQuery: (value: string) => void;
  onSelect: (id: number) => void;
  label: string;
  version: string;
  champions: Record<number, DDChampion>;
  kind?: 'pick' | 'ban';
}) {
  const term = query.trim().toLowerCase();
  const matches = Object.values(champions)
    .sort((a, b) => a.name.localeCompare(b.name))
    .filter((champ) => Number(champ.key) !== value)
    .filter((champ) => !term || champ.name.toLowerCase().includes(term))
    .slice(0, 8);
  const selectedChamp = value > 0 ? champions[value] : undefined;

  return (
    <div className={`play-champ-slot ${value > 0 ? 'is-selected' : ''} ${kind === 'ban' ? 'is-ban' : ''}`}>
      <div className="play-champ-slot__top">
        <div className="play-champ-slot__identity">
          <span className="play-champ-slot__portrait" aria-hidden="true">
            {selectedChamp && version ? (
              <img src={ddChampionIcon(version, selectedChamp.id)} alt="" />
            ) : kind === 'ban' ? (
              <Ban className="w-4 h-4" />
            ) : (
              <Swords className="w-4 h-4" />
            )}
          </span>
          <div className="play-champ-slot__copy">
            <span className="play-champ-slot__label">
              {kind === 'ban' ? <Ban className="w-3 h-3 text-rose-400" /> : <Swords className="w-3 h-3 text-cyan-300" />}
              {label}
            </span>
            <strong>{selectedChamp?.name || (value ? `Champion ${value}` : 'Not assigned')}</strong>
          </div>
        </div>
        {value > 0 && (
          <button
            type="button"
            onClick={() => onSelect(0)}
            aria-label={`Clear ${label}`}
            className="play-champ-slot__clear"
            title="Clear selection"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="play-champ-slot__search">
        <Search className="w-3.5 h-3.5 text-[#8b96ab] shrink-0" />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="Search champion…"
          aria-label={label}
        />
        {query && (
          <button
            type="button"
            onClick={() => onQuery('')}
            aria-label={`Clear ${label} search`}
            className="text-[#8b96ab] hover:text-white cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {term ? (
        <div className="play-champ-slot__results">
          {matches.map((champ) => (
            <button
              type="button"
              key={champ.key}
              onClick={() => {
                onSelect(Number(champ.key));
                onQuery('');
              }}
              className="play-champ-slot__result"
            >
              <img src={ddChampionIcon(version, champ.id)} alt="" loading="lazy" />
              <span>{champ.name}</span>
            </button>
          ))}
          {!matches.length && <span className="play-champ-slot__empty">No matching champions</span>}
        </div>
      ) : null}
    </div>
  );
}

export function TimingControl({ label, mode, seconds, onMode, onSeconds }: {
  label: string;
  mode: TimingMode;
  seconds: number;
  onMode: (value: TimingMode) => void;
  onSeconds: (value: number) => void;
}) {
  return (
    <div className="play-timing-row">
      <div className="play-timing-row__label">
        <Clock3 className="w-3.5 h-3.5 text-cyan-300" />
        <span>{label}</span>
      </div>
      <div className="flex items-center gap-2">
        <GlassSelect
          value={mode}
          onChange={(val) => onMode(val as TimingMode)}
          ariaLabel={`${label} timing`}
          menuTitle={label}
          searchable={false}
          className="min-w-[172px]"
          options={[
            { value: 'immediate', label: 'Immediately', icon: <Clock3 className="w-3.5 h-3.5 text-cyan-300" /> },
            { value: 'last-second', label: 'With time remaining', icon: <Clock3 className="w-3.5 h-3.5 text-cyan-300" /> },
            { value: 'after', label: 'After delay', icon: <Clock3 className="w-3.5 h-3.5 text-[#9ba6b8]" /> },
          ]}
        />
        {mode !== 'immediate' && (
          <label className="play-flow__timing-seconds flex items-center gap-1 text-xs text-[#9ba6b8]">
            <input type="number" min={mode === 'last-second' ? 1 : 0} max="60" value={seconds} onChange={(event) => onSeconds(Math.max(mode === 'last-second' ? 1 : 0, Math.min(60, Number(event.target.value) || (mode === 'last-second' ? 1 : 0))))} aria-label={`${label} seconds`} className="play-flow__timing-input rounded-lg bg-white/[0.06] border border-white/15 text-white text-center focus:border-cyan-400/35 focus:outline-none" />
            <span>s</span>
          </label>
        )}
      </div>
    </div>
  );
}

function ChampionPrioritySearch({ champions, version, excluded, onAdd }: {
  champions: Record<number, DDChampion>;
  version: string;
  excluded: Set<number>;
  onAdd: (championId: number) => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = term ? Object.values(champions)
    .filter((champion) => !excluded.has(Number(champion.key)) && champion.name.toLowerCase().includes(term))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 6) : [];
  return (
    <div className="play-flow__priority-search">
      <label><Search className="h-3.5 w-3.5" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Add a champion…" aria-label="Add champion to priority" /></label>
      {term && <div className="play-flow__priority-search-results">
        {matches.map((champion) => <button type="button" key={champion.key} onClick={() => { onAdd(Number(champion.key)); setQuery(''); }}><img src={ddChampionIcon(version, champion.id)} alt="" /><span>{champion.name}</span></button>)}
        {!matches.length && <small>No available champions match.</small>}
      </div>}
    </div>
  );
}

export function ArenaPriorityEditor({ items, champions, version, onChange }: {
  items: ArenaPriorityItem[];
  champions: Record<number, DDChampion>;
  version: string;
  onChange: (items: ArenaPriorityItem[]) => void;
}) {
  const championIDs = new Set(items.filter((item): item is Extract<ArenaPriorityItem, { type: 'champion' }> => item.type === 'champion').map((item) => item.championId));
  const move = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  const add = (item: ArenaPriorityItem) => {
    if (items.length >= 12) return;
    onChange([...items, item]);
  };
  return (
    <section className="play-flow__priority-editor" aria-labelledby="arena-priority-title">
      <div><strong id="arena-priority-title">Arena pick priority</strong><p>RiftOps tries each choice in order. Bravery falls through if League rejects it.</p></div>
      <ol>
        {items.map((item, index) => {
          const champion = item.type === 'champion' ? champions[item.championId] : null;
          const label = item.type === 'bravery' ? 'Bravery' : item.type === 'firstAvailable' ? 'First available champion' : champion?.name || `Champion ${item.championId}`;
          return <li key={item.type === 'champion' ? `champion-${item.championId}` : item.type}>
            <span className="play-flow__priority-rank">{index + 1}</span>
            {item.type === 'champion' ? <img src={ddChampionIcon(version, champion?.id || String(item.championId))} alt="" /> : <Sparkles className="h-4 w-4" />}
            <span><strong>{label}</strong><small>{item.type === 'bravery' ? 'League random choice (-3)' : item.type === 'firstAvailable' ? 'Prevents a missed Arena selection' : 'Specific champion when available'}</small></span>
            <span className="play-flow__priority-actions"><button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${label} up`}>↑</button><button type="button" onClick={() => move(index, 1)} disabled={index === items.length - 1} aria-label={`Move ${label} down`}>↓</button><button type="button" onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove ${label}`}>×</button></span>
          </li>;
        })}
      </ol>
      <div className="play-flow__priority-add">
        {!items.some((item) => item.type === 'bravery') && <button type="button" className="btn-secondary" onClick={() => add({ type: 'bravery' })}>+ Bravery</button>}
        {!items.some((item) => item.type === 'firstAvailable') && <button type="button" className="btn-secondary" onClick={() => add({ type: 'firstAvailable' })}>+ First available</button>}
      </div>
      <ChampionPrioritySearch champions={champions} version={version} excluded={championIDs} onAdd={(championId) => add({ type: 'champion', championId })} />
      <small>{items.length}/12 priorities</small>
    </section>
  );
}

export function ARAMPriorityEditor({ championIDs, champions, version, onChange }: {
  championIDs: number[];
  champions: Record<number, DDChampion>;
  version: string;
  onChange: (championIDs: number[]) => void;
}) {
  const move = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= championIDs.length) return;
    const next = [...championIDs];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  return (
    <section className="play-flow__priority-editor" aria-labelledby="aram-priority-title">
      <div><strong id="aram-priority-title">ARAM favorites</strong><p>RiftOps uses a higher favorite from cards or the bench. Rerolls always stay manual.</p></div>
      <ol>
        {championIDs.map((championID, index) => {
          const champion = champions[championID];
          const label = champion?.name || `Champion ${championID}`;
          return <li key={championID}><span className="play-flow__priority-rank">{index + 1}</span><img src={ddChampionIcon(version, champion?.id || String(championID))} alt="" /><span><strong>{label}</strong><small>Use when available</small></span><span className="play-flow__priority-actions"><button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${label} up`}>↑</button><button type="button" onClick={() => move(index, 1)} disabled={index === championIDs.length - 1} aria-label={`Move ${label} down`}>↓</button><button type="button" onClick={() => onChange(championIDs.filter((id) => id !== championID))} aria-label={`Remove ${label}`}>×</button></span></li>;
        })}
      </ol>
      <ChampionPrioritySearch champions={champions} version={version} excluded={new Set(championIDs)} onAdd={(championID) => { if (championIDs.length < 12) onChange([...championIDs, championID]); }} />
      <small>{championIDs.length}/12 favorites · no automatic rerolls</small>
    </section>
  );
}

export function SwitchRow({ label, description, checked, onChange, disabled = false }: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`play-flow__switch-row ${checked ? 'is-on' : ''} ${disabled ? 'is-disabled' : ''}`}>
      <span className="play-flow__switch-copy">
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <span className="play-flow__switch-control">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} />
        <span className="play-flow__switch-visual" aria-hidden="true"><span /></span>
        <span className="play-flow__switch-state" aria-hidden="true">{checked ? 'On' : 'Off'}</span>
      </span>
    </label>
  );
}
