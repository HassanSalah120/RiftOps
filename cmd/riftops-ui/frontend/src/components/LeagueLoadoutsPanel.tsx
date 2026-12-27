import { runReviewedOperation } from '../lib/reviewedOperation';
import { useCallback, useEffect, useState } from 'react';
import { Eye, Layers3, Loader2, Pencil, RefreshCw, Shield, Smile, Sparkles, Swords, Trash2, UserRound, WifiOff } from 'lucide-react';
import {
  fetchLeagueLoadouts,
  invalidateCachedJSON,
  peekCachedJSON,
  previewExpandedReviewedOperation,
  type LeagueLoadoutItem,
  type LeagueLoadouts,
} from '../api';
import ReviewOperationModal, { type ReviewOperationData } from './ReviewOperationModal';
import { EmptyState, StatusBadge, WorkspaceSection } from './DesignPrimitives';
import { OfflineStandby, RefreshIndicator, SkeletonRowList, StateBanner } from './StatePrimitives';
import PageHeader from './PageHeader';
import { useLCUConnection } from '../context/lcuConnectionContext';
import { errorMessage, friendlyErrorMessage } from '../lib/errors';

type Feedback = { tone: 'success' | 'error'; message: string } | null;

function summarizeLoadoutCategories(rawSlots: Record<string, unknown> | undefined) {
  const keys = Object.keys(rawSlots || {});
  const counts = { wards: 0, emotes: 0, icons: 0, spells: 0, cosmetics: 0 };
  for (const rawKey of keys) {
    const key = rawKey.toUpperCase();
    if (key.includes('WARD')) counts.wards += 1;
    else if (key.includes('EMOTE')) counts.emotes += 1;
    else if (key.includes('ICON') || key.includes('REGALIA') || key.includes('BANNER') || key.includes('CREST')) counts.icons += 1;
    else if (key.includes('SPELL') || key.includes('CHAMPION') || key.includes('SKIN') || key.includes('RUNE')) counts.spells += 1;
    else counts.cosmetics += 1;
  }
  return [
    { key: 'wards', label: 'Wards', count: counts.wards, icon: Eye },
    { key: 'emotes', label: 'Emotes', count: counts.emotes, icon: Smile },
    { key: 'icons', label: 'Icons & Banners', count: counts.icons, icon: UserRound },
    { key: 'spells', label: 'Spells & Skins', count: counts.spells, icon: Swords },
    { key: 'cosmetics', label: 'Arena & Titles', count: counts.cosmetics, icon: Sparkles },
  ].filter((item) => item.count > 0);
}

export default function LeagueLoadoutsPanel() {
  const { connected } = useLCUConnection();
  const [data, setData] = useState<LeagueLoadouts | null>(() => peekCachedJSON<LeagueLoadouts>('/api/lcu/loadouts?scope=account')?.value ?? null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [renameTarget, setRenameTarget] = useState<LeagueLoadoutItem | null>(null);
  const [renameName, setRenameName] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [review, setReview] = useState<ReviewOperationData | null>(null);

  const refresh = useCallback(async (force = false) => {
    if (!connected) return;
    if (force) invalidateCachedJSON('/api/lcu/loadouts');
    setLoading(true);
    try {
      setData(await fetchLeagueLoadouts());
      setFeedback(null);
    } catch (reason) {
      setFeedback({ tone: 'error', message: friendlyErrorMessage(reason, 'League loadouts are unavailable for this patch.').message });
    } finally {
      setLoading(false);
    }
  }, [connected]);

  useEffect(() => { void refresh(); }, [refresh]);

  const reviewChange = async (loadout: LeagueLoadoutItem, kind: 'loadout-rename' | 'loadout-delete', nameOverride?: string) => {
    const id = String(loadout?.id || '').trim();
    if (!id) return;
    let name = String(loadout?.name || 'League loadout');
    if (preparing) return;
    if (kind === 'loadout-rename') {
      const nextName = nameOverride?.trim();
      if (!nextName || nextName === name) return;
      name = nextName;
    }
    setPreparing(true);
    try {
      const preview = await previewExpandedReviewedOperation({ kind, loadoutChange: { id, ...(kind === 'loadout-rename' ? { name } : {}) } });
      setRenameTarget(null);
      setReview({ previewId: preview.id, kind: preview.kind, title: kind === 'loadout-delete' ? 'Delete League loadout' : 'Rename League loadout', description: 'Review this League profile-loadout change before sending it.', confirmation: preview.confirmation, targetCount: 1, targetLabels: [name] });
    } catch (reason) {
      setFeedback({ tone: 'error', message: errorMessage(reason, 'Could not prepare the loadout change.') });
    } finally { setPreparing(false); }
  };

  const confirmReview = async (previewID: string, confirmation: string) => {
    const status = await runReviewedOperation(previewID, confirmation);
    if (status.state !== 'complete') throw new Error(`Operation ${status.state}`);
    setReview(null);
    setFeedback({ tone: 'success', message: 'League loadout updated.' });
    await refresh();
  };

  if (!connected) {
    return (
      <div className="space-y-4">
        <PageHeader
          variant="collection"
          icon={Layers3}
          eyebrow="PROFILE STUDIO"
          title="League loadouts"
          description="Inspect account-scoped cosmetic loadouts from the local League Client."
          meta={<StatusBadge tone="neutral">League offline</StatusBadge>}
        />
        <OfflineStandby
          icon={WifiOff}
          title="Connect League to inspect loadouts"
          description="League cosmetic loadouts (wards, emotes, icons, and summoner spell bindings) load from the signed-in client."
          primaryAction={<button type="button" className="btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('riftops:navigate', { detail: 'play' }))}>Open Play &amp; Queue</button>}
          highlights={[
            { icon: Eye, title: 'Ward & Banner Slots', detail: 'Inspect active ward skins, banners, and account cosmetic slots.' },
            { icon: Smile, title: 'Emote Wheel Composition', detail: 'Review equipped wheel slots across saved League loadouts.' },
            { icon: Swords, title: 'Summoner & Rune Bindings', detail: 'Check slot health and rename saved loadouts safely.' },
          ]}
        />
      </div>
    );
  }

  const hasItems = Boolean(data?.items?.length);

  return (
    <div className="space-y-4" aria-busy={loading || preparing}>
      <PageHeader
        variant="collection"
        icon={Layers3}
        eyebrow="PROFILE STUDIO"
        title="League loadouts"
        description="Inspect account-scoped cosmetic loadouts. Slot composition stays read-only until League semantics are verified."
        meta={<StatusBadge tone={connected ? 'live' : 'neutral'} pulse={connected}>{connected ? 'Live loadouts' : 'League offline'}</StatusBadge>}
        actions={<button type="button" className="page-header__button" onClick={() => void refresh(true)} disabled={loading} aria-busy={loading}><RefreshCw className={loading ? 'animate-spin' : ''} /> Refresh</button>}
      />
      {renameTarget && <form className="loadout-rename" onSubmit={(event) => { event.preventDefault(); void reviewChange(renameTarget, 'loadout-rename', renameName); }}><label>New loadout name<input autoFocus maxLength={64} value={renameName} disabled={preparing} onChange={(event) => setRenameName(event.target.value)} required /></label><button type="submit" className="btn-primary inline-flex items-center gap-1.5" disabled={preparing || !renameName.trim()}>{preparing && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}<span>{preparing ? 'Preparing…' : 'Review rename'}</span></button><button type="button" className="btn-secondary" onClick={() => setRenameTarget(null)} disabled={preparing}>Cancel</button></form>}
      <WorkspaceSection eyebrow="LOADOUT INVENTORY" title="Saved loadouts" description={`${data?.items?.length || 0} cosmetic loadouts found in client`}>
        {loading && hasItems && (
          <div className="mb-3">
            <RefreshIndicator refreshing label="Refreshing account loadouts…" />
          </div>
        )}
        {feedback && (
          <div className="mb-3">
            <StateBanner
              kind={feedback.tone === 'error' ? 'error' : 'success'}
              compact
              message={feedback.message}
              actionLabel={feedback.tone === 'error' ? 'Retry' : undefined}
              onAction={feedback.tone === 'error' ? () => void refresh(true) : undefined}
            />
          </div>
        )}
        {data && !data.ready && <p className="text-xs text-text-dim mb-3">League has not marked profile loadouts ready yet.</p>}
        {loading && !hasItems ? (
          <SkeletonRowList count={4} />
        ) : !hasItems && !feedback?.message ? (
          <EmptyState
            size="compact"
            icon={Layers3}
            title="No saved League loadouts"
            description="No account-scoped cosmetic loadouts were returned by the League Client."
            action={<button type="button" className="btn-secondary" onClick={() => void refresh(true)}>Refresh</button>}
          />
        ) : null}
        <div className="space-y-3">
          {(data?.items || []).map((loadout) => {
            const rawSlots = loadout.loadout || loadout.slots || {};
            const totalSlots = Object.keys(rawSlots).length;
            const categories = summarizeLoadoutCategories(rawSlots);
            return (
              <article
                key={String(loadout.id)}
                className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <strong className="text-sm font-semibold text-slate-50">{loadout.name || 'Unnamed loadout'}</strong>
                      <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                        {loadout.scope || 'account'}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] font-semibold text-slate-300 tabular-nums">
                        {totalSlots} slots
                      </span>
                    </div>
                    <small className="block text-[11px] text-slate-400 font-mono truncate">ID {loadout.id}</small>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="ro-btn-ghost h-8 px-3 text-xs cursor-pointer"
                      disabled={preparing}
                      onClick={() => {
                        setRenameTarget(loadout);
                        setRenameName(loadout.name || '');
                      }}
                    >
                      <Pencil className="w-3.5 h-3.5" /> Rename
                    </button>
                    <button
                      type="button"
                      className="btn-danger h-8 px-3 text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      disabled={preparing}
                      onClick={() => void reviewChange(loadout, 'loadout-delete')}
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </div>
                </div>

                {categories.length > 0 && (
                  <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap gap-2">
                    {categories.map(({ key, label, count, icon: CatIcon }) => (
                      <span
                        key={key}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.08] text-[11px] text-slate-200 tabular-nums"
                      >
                        <CatIcon className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                        <span>{label}</span>
                        <strong className="text-cyan-200">{count}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );
          })}

          <div className="px-4 py-3 rounded-xl bg-white/[0.02] border border-white/[0.06] flex items-center gap-3 text-xs text-slate-400">
            <Shield className="w-4 h-4 text-cyan-300 shrink-0" />
            <span>Cosmetic slot composition stays read-only while League updates seasonal slot schemas; renaming and deleting are reviewed safely.</span>
          </div>
        </div>
      </WorkspaceSection>
      <ReviewOperationModal operation={review} onClose={() => setReview(null)} onConfirm={confirmReview} />
    </div>
  );
}
