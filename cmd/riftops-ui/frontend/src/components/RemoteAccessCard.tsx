import { Copy, Lock, QrCode, RefreshCw, ShieldCheck, Smartphone, Unplug, Wifi } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePolling } from '../hooks/usePolling';
import * as api from '../api';
import { ActionFeedback, type FeedbackState } from './DesignPrimitives';
import { SkeletonCard, StatePanel } from './StatePrimitives';
import { errorMessage } from '../lib/errors';

function relativeTime(value?: string): string {
  const time = value ? new Date(value).getTime() : NaN;
  if (!Number.isFinite(time)) return 'unknown';
  const remaining = time - Date.now();
  if (remaining <= 0) return 'expired';
  if (remaining < 3600000) return `${Math.max(1, Math.round(remaining / 60000))}m left`;
  return `${Math.max(1, Math.round(remaining / 3600000))}h left`;
}

export default function RemoteAccessCard({ showToast }: { showToast: (message: string, type?: 'info' | 'success' | 'error') => void }) {
  const [status, setStatus] = useState<api.RemoteAccessStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState('');
  const [qrNonce, setQrNonce] = useState(() => Date.now());
  const [feedback, setFeedback] = useState<FeedbackState>(null);
  const actionLock = useRef(false);
  const [now, setNow] = useState(Date.now());

  const refresh = useCallback(async () => {
    try { setStatus(await api.fetchRemoteAccessStatus()); setStatusError(''); }
    catch (error) { setStatusError(errorMessage(error, 'Phone control status could not be read.')); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  usePolling(refresh, 30000, true);
  usePolling(() => setNow(Date.now()), 1000, true);

  const toggle = async () => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy('toggle');
    try {
      const enabled = !status?.enabled;
      const next = await api.setRemoteAccessEnabled(enabled);
      setStatus(next); setQrNonce(Date.now());
      setFeedback({ tone: 'success', message: enabled ? 'Phone control is enabled. Scan the QR to pair.' : 'Phone control is off and active phone sessions are closed.' });
      showToast(enabled ? 'Phone control is ready to pair' : 'Phone control stopped', enabled ? 'success' : 'info');
    } catch (error) { const message = errorMessage(error, 'Could not change phone control'); setFeedback({ tone: 'error', message }); showToast(message, 'error'); }
    finally { actionLock.current = false; setBusy(''); }
  };

  const newQR = async () => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy('qr');
    try { setStatus(await api.rotateRemoteAccess()); setQrNonce(Date.now()); setFeedback({ tone: 'success', message: 'A fresh one-time QR is ready to scan.' }); showToast('Fresh one-time QR generated', 'success'); }
    catch (error) { const message = errorMessage(error, 'Could not generate a pairing code'); setFeedback({ tone: 'error', message }); showToast(message, 'error'); }
    finally { actionLock.current = false; setBusy(''); }
  };

  const revoke = async (id?: string) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(id || 'all');
    try {
      setStatus(id ? await api.revokeRemoteSession(id) : await api.revokeAllRemoteSessions());
      setFeedback({ tone: 'success', message: id ? 'The selected phone session was disconnected.' : 'All phone sessions were disconnected.' });
      showToast(id ? 'Phone disconnected' : 'All phones disconnected', 'success');
    } catch (error) { const message = errorMessage(error, 'Could not disconnect phone'); setFeedback({ tone: 'error', message }); showToast(message, 'error'); }
    finally { actionLock.current = false; setBusy(''); }
  };

  const copy = async () => {
    if (!status?.url) return;
    try { await navigator.clipboard.writeText(status.url); setFeedback({ tone: 'success', message: 'One-time pairing link copied.' }); showToast('One-time pairing link copied', 'success'); }
    catch { setFeedback({ tone: 'error', message: 'Copy failed. Scan the QR instead.' }); showToast('Copy failed; scan the QR instead', 'error'); }
  };

  const sessions = status?.sessions || [];
  const pairingExpired = Boolean(status?.expiresAt && new Date(status.expiresAt).getTime() <= now);
  const isActive = Boolean(status?.enabled);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* Left Column: Hero Pairing Control + 3-Step Visual Timeline */}
      <section className="lg:col-span-6 ro-panel p-5 flex flex-col justify-between gap-5">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/35 grid place-items-center text-cyan-300 shrink-0">
                <Smartphone className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-50 leading-tight">Control RiftOps from your phone</h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Pair over the same private Wi-Fi, then manage lobby, ready check, champion select, and runes remotely.
                </p>
              </div>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border shrink-0 ${
                isActive
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  : 'bg-white/[0.05] border-white/12 text-slate-400'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.75)]' : 'bg-slate-500'}`} />
              {statusError ? 'UNKNOWN' : loading ? 'CHECKING' : isActive ? 'ACTIVE' : 'OFF'}
            </span>
          </div>

          <ActionFeedback state={feedback} className="remote-access__feedback" />

          {loading && !status && !statusError ? (
            <SkeletonCard rows={2} />
          ) : statusError ? (
            <StatePanel
              compact
              kind="error"
              icon={Wifi}
              title="Connection status unavailable"
              description={statusError}
              action={
                <button type="button" className="btn-secondary" onClick={() => { setLoading(true); void refresh(); }} disabled={loading} aria-busy={loading}>
                  <RefreshCw className={loading ? 'animate-spin' : ''} /> Retry status
                </button>
              }
            />
          ) : !status?.enabled ? (
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <strong className="block text-xs font-semibold text-slate-100">Off by default</strong>
                <span className="block text-[11px] text-slate-400 mt-0.5">No LAN port is open until you enable phone control.</span>
              </div>
              <button
                type="button"
                className="ro-btn-primary h-9 px-4 text-xs cursor-pointer shrink-0 disabled:opacity-50"
                disabled={busy !== '' || loading}
                aria-busy={busy === 'toggle'}
                onClick={() => void toggle()}
              >
                {busy === 'toggle' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                <span>Enable remote access</span>
              </button>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-cyan-500/12 border border-cyan-400/30 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <strong className="block text-xs font-semibold text-slate-50">Remote listener active</strong>
                <span className="block text-[11px] text-cyan-200/80 mt-0.5">Scan the QR on the right or manage connected sessions below.</span>
              </div>
              {!status.remote && (
                <button
                  type="button"
                  className="ro-btn-ghost h-8 px-3 text-xs text-rose-300 border-rose-400/35 cursor-pointer shrink-0"
                  disabled={busy !== ''}
                  onClick={() => void toggle()}
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>Turn off &amp; disconnect</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sleek 3-Step Visual Timeline */}
        <div className="pt-4 border-t border-white/[0.07] space-y-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">How Pairing Works</div>
          <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[
              { step: '01', title: 'Enable listener', detail: 'Stays off until enabled', active: true },
              { step: '02', title: 'Scan QR', detail: 'One-time code per phone', active: isActive },
              { step: '03', title: 'Manage session', detail: 'Revoke access anytime', active: sessions.length > 0 },
            ].map((item) => (
              <li
                key={item.step}
                className={`p-3 rounded-xl space-y-1 ${
                  item.active
                    ? 'bg-cyan-500/[0.11]'
                    : 'bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-bold">
                  <span className="text-cyan-300 tabular-nums">{item.step}</span>
                </div>
                <strong className="block text-xs font-semibold text-slate-100">{item.title}</strong>
                <span className="block text-[11px] text-slate-400 leading-snug">{item.detail}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Right Column: QR & Device Pairing Preview Card + Security Boundary */}
      <section className="lg:col-span-6 ro-panel p-5 flex flex-col justify-between gap-4">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">QR &amp; Device Pairing</div>
              <h2 className="text-sm font-semibold text-slate-50 mt-0.5">
                {status?.remote ? 'Paired Phone Session' : isActive ? 'One-Time Pairing Code' : 'Pairing Preview'}
              </h2>
            </div>
            {isActive && !status?.remote && (
              <button
                type="button"
                className="ro-btn-ghost h-8 px-3 text-xs cursor-pointer"
                disabled={busy !== ''}
                onClick={() => void newQR()}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy === 'qr' ? 'animate-spin' : ''}`} />
                <span>{status?.url ? 'Replace QR' : 'Pair device'}</span>
              </button>
            )}
          </div>

          {!status?.enabled ? (
            <div className="relative overflow-hidden p-5 rounded-2xl bg-white/[0.03] flex flex-col sm:flex-row items-center gap-4">
              <img
                src="/ambient/citadel.webp"
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-[0.16] [mask-image:linear-gradient(to_left,black_20%,transparent)]"
              />
              <div className="relative w-28 h-28 rounded-xl bg-black/65 grid place-items-center overflow-hidden shrink-0">
                <QrCode className="w-16 h-16 text-slate-600/50 blur-[1.5px]" aria-hidden="true" />
                <span className="w-8 h-8 rounded-full bg-cyan-500/25 grid place-items-center text-cyan-200 absolute">
                  <Lock className="w-4 h-4" />
                </span>
              </div>
              <div className="relative text-center sm:text-left space-y-2">
                <strong className="block text-sm font-semibold text-slate-100">Pairing QR locked</strong>
                <p className="text-xs text-slate-300/85 leading-relaxed">
                  Enable remote access to generate a single-use QR code and inspect paired phone sessions here.
                </p>
                <div className="flex flex-wrap justify-center sm:justify-start gap-1.5 pt-0.5">
                  {['Ready Check', 'Draft', 'Runes', 'Skins'].map((tag) => (
                    <span key={tag} className="px-2 py-0.5 rounded-md bg-white/[0.07] text-[11px] font-medium text-slate-200">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : status.remote ? (
            <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-300 shrink-0" />
              <div>
                <strong className="block text-xs font-semibold text-slate-50">This phone is connected</strong>
                <span className="block text-[11px] text-slate-400">RiftOps is ready for remote League controls. Device revocation stays desktop-only.</span>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] flex flex-wrap items-center gap-4">
                {status.url && status.pairingAvailable && !pairingExpired ? (
                  <>
                    <div className="p-2 rounded-xl bg-white shrink-0">
                      <img src={`/api/remote/qr.png?nonce=${qrNonce}`} alt="One-time RiftOps phone pairing QR code" width="120" height="120" className="block w-[120px] h-[120px]" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <strong className="block text-xs font-semibold text-slate-50">Scan this one-time code</strong>
                      <span className="block text-[11px] text-slate-400">
                        Valid for {relativeTime(status.expiresAt)} and invalidates after one pairing.
                      </span>
                      <button type="button" className="ro-btn-secondary h-8 px-3 text-xs cursor-pointer" disabled={busy !== ''} onClick={() => void copy()}>
                        <Copy className="w-3.5 h-3.5" /> Copy link
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-3">
                    <Smartphone className="w-5 h-5 text-slate-400 shrink-0" />
                    <div>
                      <strong className="block text-xs font-semibold text-slate-100">{pairingExpired ? 'Pairing code expired' : 'No active pairing code'}</strong>
                      <span className="block text-[11px] text-slate-400">Generate a fresh code to pair another device.</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <strong className="text-slate-100 font-semibold">Paired devices</strong>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {sessions.length ? `${sessions.length} active` : 'No phones connected'}
                    </span>
                    {sessions.length > 0 && (
                      <button type="button" className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 cursor-pointer" disabled={busy !== ''} onClick={() => void revoke()}>
                        Disconnect all
                      </button>
                    )}
                  </div>
                </div>
                {sessions.map((session) => (
                  <article key={session.id} className="px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <strong className="block text-slate-100 truncate">{session.device}</strong>
                      <small className="block text-[10px] text-slate-400">
                        Last seen {new Date(session.lastSeen).toLocaleString()} · {relativeTime(session.expiresAt)}
                      </small>
                    </div>
                    <button
                      type="button"
                      aria-label={`Disconnect ${session.device}`}
                      title="Disconnect this phone"
                      disabled={busy !== ''}
                      onClick={() => void revoke(session.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      {busy === session.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Unplug className="w-3.5 h-3.5" />}
                    </button>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Compact Private Network Security Badge */}
        <div className="px-3.5 py-2.5 rounded-xl bg-cyan-500/[0.08] border border-cyan-400/25 flex items-start gap-2.5 text-[11px] text-slate-300">
          <ShieldCheck className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
          <div>
            <strong className="text-slate-100 font-semibold block">Private network only</strong>
            <span className="text-slate-400">LAN traffic uses HTTPS with a local certificate. Keep phone access strictly on trusted private Wi-Fi.</span>
          </div>
        </div>
      </section>
    </div>
  );
}
