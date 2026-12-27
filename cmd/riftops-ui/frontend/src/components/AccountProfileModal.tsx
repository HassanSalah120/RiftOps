import { useRef, type FormEvent } from 'react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import type { ConnectedLeagueAccount, LaunchProfile } from '../api';
import { normalizeRegionLabel } from '../lib/accountRank';
import { useDialogFocus } from '../hooks/useDialogFocus';
import GlassSelect from './GlassSelect';

export interface AccountProfileForm {
  name: string;
  riotId: string;
  region: string;
  accountLabel: string;
  loginUsername: string;
}

interface AccountProfileModalProps {
  open: boolean;
  editingProfile: LaunchProfile | null;
  connectedAccount: ConnectedLeagueAccount | null;
  form: AccountProfileForm;
  regions: Array<{ value: string; label: string }>;
  streamerMode: boolean;
  busy?: boolean;
  error?: string;
  onChange: (next: AccountProfileForm) => void;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export default function AccountProfileModal({
  open,
  editingProfile,
  connectedAccount,
  form,
  regions,
  streamerMode,
  busy = false,
  error = '',
  onChange,
  onClose,
  onSubmit,
}: AccountProfileModalProps) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const safeClose = () => {
    if (!busy) onClose();
  };
  const dialogRef = useDialogFocus<HTMLDivElement>(open, safeClose, nameInputRef);

  if (!open) return null;

  return (
    <div
      className="accounts-modal-backdrop"
      onClick={safeClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-profile-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        aria-busy={busy}
        className="accounts-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="accounts-modal__header">
          <h3 id="account-profile-modal-title">{editingProfile ? 'Edit Account' : 'Add Account'}</h3>
          <button
            type="button"
            disabled={busy}
            onClick={safeClose}
            className="accounts-modal__close-btn disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {connectedAccount?.available && !editingProfile && (
          <div className="accounts-modal__detected">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.75)]" aria-hidden="true" />
              <strong>Connected League Account Detected</strong>
            </div>
            <p className="text-xs text-[#aebbc1] mt-1">
              Found <strong>{connectedAccount.riotId}</strong> on <strong>{normalizeRegionLabel(connectedAccount.region)}</strong>.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onChange({
                  ...form,
                  name: connectedAccount.riotId || form.name,
                  riotId: connectedAccount.riotId || form.riotId,
                  region: connectedAccount.region || form.region,
                });
              }}
              className="mt-2 text-xs font-bold text-cyan-300 hover:underline cursor-pointer disabled:opacity-50"
            >
              Use Connected Account Details
            </button>
          </div>
        )}

        <form onSubmit={onSubmit} className="accounts-modal__form">
          <div className="accounts-modal__field">
            <label htmlFor="account-modal-name">Profile Nickname *</label>
            <input
              id="account-modal-name"
              ref={nameInputRef}
              type="text"
              required
              disabled={busy}
              placeholder="e.g. Main, Smurf, Stream Acc"
              value={form.name}
              onChange={(e) => onChange({ ...form, name: e.target.value })}
            />
          </div>

          <div className="accounts-modal__field">
            <label htmlFor="account-modal-riotid">Riot ID (GameName#Tag) *</label>
            <input
              id="account-modal-riotid"
              type="text"
              required
              disabled={busy}
              placeholder="e.g. Faker#KR1"
              value={form.riotId}
              onChange={(e) => onChange({ ...form, riotId: e.target.value })}
            />
          </div>

          <div className="accounts-modal__field">
            <label htmlFor="account-modal-region">Region Server *</label>
            <GlassSelect
              id="account-modal-region"
              variant="field"
              disabled={busy}
              searchable={false}
              value={form.region}
              onChange={(val) => onChange({ ...form, region: val })}
              ariaLabel="Region Server"
              options={regions
                .filter((r) => r.value !== 'all')
                .map((r) => ({
                  value: r.value,
                  label: r.label,
                  badge: r.value,
                }))}
            />
          </div>

          <div className="accounts-modal__field">
            <label htmlFor="account-modal-username">Sign-in Username (Optional)</label>
            <input
              id="account-modal-username"
              type={streamerMode ? 'password' : 'text'}
              disabled={busy}
              placeholder="For reference only"
              value={form.loginUsername}
              onChange={(e) => onChange({ ...form, loginUsername: e.target.value })}
            />
          </div>

          <div className="accounts-modal__field">
            <label htmlFor="account-modal-note">Label / Note (Optional)</label>
            <input
              id="account-modal-note"
              type="text"
              disabled={busy}
              placeholder="e.g. Ranked duo with Alex"
              value={form.accountLabel}
              onChange={(e) => onChange({ ...form, accountLabel: e.target.value })}
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="accounts-modal__actions">
            <button
              type="button"
              disabled={busy}
              onClick={safeClose}
              className="accounts-modal__btn-secondary disabled:opacity-50"
            >
              Cancel
            </button>
            <button type="submit" disabled={busy} className="accounts-modal__btn-primary inline-flex items-center gap-1.5 disabled:opacity-60">
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>{busy ? 'Saving…' : editingProfile ? 'Save Changes' : 'Add Profile'}</span>
            </button>
          </div>

          <div className="mt-3.5 pt-3 border-t border-white/10 flex items-start gap-2 text-xs text-[#8f9ca3]">
            <ShieldCheck className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              To enable 1-click login switching, sign into Riot Client with <strong className="text-slate-50">"Stay signed in"</strong> checked, then click <strong className="text-cyan-300">"Save Current Login"</strong> in Accounts Hub.
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
