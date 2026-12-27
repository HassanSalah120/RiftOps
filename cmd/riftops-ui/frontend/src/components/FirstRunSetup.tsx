import { useState } from 'react';
import { ArrowRight, Check, ChevronDown, Eye, Gauge, Loader2, RotateCcw, Swords } from 'lucide-react';
import { GAMES } from '../types';
import { PERFORMANCE_MODES, type PerformanceMode } from '../context/lcuConnectionContext';
import { useLocale } from '../context/localeContext';
import GlassSelect from './GlassSelect';
import '../styles/firstRunSetup.css';

type SetupChoices = { game: string; startupStatus: string; performance: PerformanceMode };

export default function FirstRunSetup({
  game,
  startupStatus,
  performance,
  preferencesReady,
  preferencesLoading,
  onRetryPreferences,
  onApply,
  onSkip,
}: {
  game: string;
  startupStatus: string;
  performance: PerformanceMode;
  preferencesReady: boolean;
  preferencesLoading: boolean;
  onRetryPreferences?: () => void;
  onApply: (choices: SetupChoices) => Promise<void>;
  onSkip: () => void;
}) {
  const { t } = useLocale();
  const [choices, setChoices] = useState<SetupChoices>({ game, startupStatus, performance });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const apply = async () => {
    setBusy(true);
    setError('');
    try { await onApply(choices); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save setup. Try again or skip for now.'); }
    finally { setBusy(false); }
  };

  const gameLabel = GAMES.find((item) => item.value === choices.game)?.label || 'League of Legends';
  const presenceLabel =
    { last: 'Remember last status', chat: 'Online', offline: 'Offline (masked)', mobile: 'Mobile' }[choices.startupStatus] ||
    'Remember last status';

  return (
    <main className="first-run" aria-labelledby="first-run-title">
      <div className="first-run__content">
        <div className="first-run__card ro-glass-panel">
          <div className="first-run__header">
            <div className="ro-brand">
              <img src="/branding/rift-mark.svg" alt="" width="34" height="34" />
              <strong>RiftOps</strong>
            </div>
            <span className="first-run__badge">{t('setup.badge')}</span>
          </div>

          <h1 id="first-run-title">{t('setup.title')}</h1>
          <p className="first-run__intro">
            {t('setup.intro')}
          </p>

          <section className="first-run__defaults" aria-label="Your starting settings">
            <div className="first-run__summary-grid">
              <div className="first-run__summary-tile">
                <span className="first-run__tile-icon" aria-hidden="true">
                  <Swords size={15} />
                </span>
                <div className="min-w-0">
                  <small>{t('setup.game')}</small>
                  <strong>{gameLabel}</strong>
                </div>
              </div>

              <div className="first-run__summary-tile">
                <span className="first-run__tile-icon" aria-hidden="true">
                  <Eye size={15} />
                </span>
                <div className="min-w-0">
                  <small>{t('setup.presence')}</small>
                  <strong>{presenceLabel}</strong>
                </div>
              </div>

              <div className="first-run__summary-tile">
                <span className="first-run__tile-icon" aria-hidden="true">
                  <Gauge size={15} />
                </span>
                <div className="min-w-0">
                  <small>{t('setup.activity')}</small>
                  <strong>
                    {PERFORMANCE_MODES[choices.performance].label}
                    {choices.performance === 'balanced' && (
                      <span className="first-run__recommended">{t('setup.recommended')}</span>
                    )}
                  </strong>
                </div>
              </div>
            </div>

            <p className="first-run__assurance">
              <Check size={14} aria-hidden="true" />
              <span>{t('setup.assurance')}</span>
            </p>
          </section>

          {preferencesReady && (
            <details className="first-run__customize">
              <summary>
                <span>{t('setup.customize')}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className="first-run__fields">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Preferred game</span>
                  <GlassSelect
                    variant="field"
                    disabled={busy}
                    searchable={false}
                    value={choices.game}
                    onChange={(val) => setChoices({ ...choices, game: val })}
                    ariaLabel="Preferred game"
                    options={GAMES.map((item) => ({ value: item.value, label: item.label }))}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Launch presence</span>
                  <GlassSelect
                    variant="field"
                    disabled={busy}
                    searchable={false}
                    value={choices.startupStatus}
                    onChange={(val) => setChoices({ ...choices, startupStatus: val })}
                    ariaLabel="Launch presence"
                    options={[
                      { value: 'last', label: 'Remember last status' },
                      { value: 'chat', label: 'Online', icon: <span className="w-2 h-2 rounded-full bg-emerald-400" /> },
                      { value: 'offline', label: 'Offline (masked)', icon: <span className="w-2 h-2 rounded-full bg-cyan-400" /> },
                      { value: 'mobile', label: 'Mobile', icon: <span className="w-2 h-2 rounded-full bg-sky-400" /> },
                    ]}
                  />
                </div>
                <fieldset disabled={busy}>
                  <legend>Background activity</legend>
                  <div className="first-run__radio-grid">
                    {Object.entries(PERFORMANCE_MODES).map(([value, mode]) => {
                      const active = choices.performance === value;
                      return (
                        <label className={`first-run__radio ${active ? 'is-selected' : ''}`} key={value}>
                          <input
                            type="radio"
                            name="setup-performance"
                            value={value}
                            checked={active}
                            onChange={() => setChoices({ ...choices, performance: value as PerformanceMode })}
                          />
                          <span>
                            <strong>{mode.label}</strong>
                            <small>{mode.description}</small>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
            </details>
          )}

          {preferencesLoading && <p className="first-run__loading" role="status">Loading your settings… You can skip and explore while they load.</p>}
          {!preferencesReady && !preferencesLoading && (
            <div role="alert" className="first-run__error flex flex-wrap items-center justify-between gap-2">
              <span>Settings couldn’t be loaded. Skip for now or retry loading.</span>
              {onRetryPreferences && (
                <button type="button" className="btn-secondary text-xs py-1 px-2.5 inline-flex items-center gap-1" onClick={onRetryPreferences}>
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}
          {error && <p className="first-run__error" role="alert">{error}</p>}

          <div className="first-run__actions">
            <button type="button" className="ro-btn-primary inline-flex items-center justify-center gap-2" disabled={busy || !preferencesReady} aria-busy={busy} onClick={() => void apply()}>
              {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              <span>{busy ? t('setup.saving') : t('setup.save')}</span>
              {!busy && <ArrowRight size={17} aria-hidden="true" />}
            </button>
            <button type="button" className="ro-btn-secondary" disabled={busy} onClick={onSkip}>{t('setup.skip')}</button>
          </div>
        </div>
      </div>
    </main>
  );
}
