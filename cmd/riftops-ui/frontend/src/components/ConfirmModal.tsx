import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, ShieldAlert } from 'lucide-react';
import type { ConfirmAction } from '../types';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { errorMessage } from '../lib/errors';

export default function ConfirmModal({
  action,
  onClose,
}: {
  action: ConfirmAction;
  onClose: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const safeClose = () => {
    if (!confirming) onClose();
  };
  const dialogRef = useDialogFocus<HTMLDivElement>(action.open, safeClose, cancelRef);

  useEffect(() => {
    if (action.open) {
      setConfirming(false);
      setError('');
    }
  }, [action.open, action.title]);

  if (!action.open) return null;

  const handleConfirm = async () => {
    if (confirming) return;
    setConfirming(true);
    setError('');
    try {
      await action.onConfirm();
    } catch (err) {
      setError(errorMessage(err, 'Action could not be completed. Please try again.'));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fadeIn"
      onClick={safeClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-description"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        aria-busy={confirming}
        className="hextech-modal max-w-sm w-full p-5 space-y-4 shadow-2xl relative overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Hextech Gold top accent border line */}
        <div className={`absolute top-0 left-0 right-0 h-1 ${action.danger ? 'bg-danger shadow-[0_0_12px_#ff4655]' : 'bg-primary shadow-[0_0_12px_rgba(6, 182, 212,0.5)]'}`} />

        <div className="flex items-start gap-3">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
            action.danger
              ? 'bg-danger/10 border-danger/30 text-danger'
              : 'bg-primary/10 border-primary/30 text-primary'
          }`}>
            {action.danger ? <AlertTriangle className="w-5 h-5" aria-hidden="true" /> : <ShieldAlert className="w-5 h-5" aria-hidden="true" />}
          </div>
          <div>
            <h4 id="confirm-title" className="text-sm font-black text-white">{action.title}</h4>
            <p id="confirm-description" className="text-xs text-text-muted mt-1 leading-relaxed whitespace-pre-line">{action.message}</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2.5 pt-2 border-t border-white/[0.06]">
          <button
            ref={cancelRef}
            type="button"
            disabled={confirming}
            onClick={safeClose}
            className="px-4 py-2 rounded-xl text-xs font-bold text-text-muted hover:text-white bg-white/[0.04] hover:bg-white/[0.08] transition cursor-pointer border border-white/[0.06] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={confirming}
            onClick={() => void handleConfirm()}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60 ${
              action.danger
                ? 'bg-danger text-white hover:bg-red-600 shadow-[0_0_18px_rgba(255,70,85,0.4)]'
                : 'btn-primary'
            }`}
          >
            {confirming && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>{confirming ? 'Processing…' : action.actionLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
