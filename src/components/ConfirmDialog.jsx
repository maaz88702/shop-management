import { useId, useLayoutEffect, useRef } from 'react';
import { AlertCircle, LoaderCircle, Trash2, X } from 'lucide-react';

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Delete product',
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}) {
  const dialogRef = useRef(null);
  const cancelButtonRef = useRef(null);
  const titleId = useId();
  const descriptionId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
      cancelButtonRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleCancel = (event) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    onCancel();
  };

  return (
    <dialog
      ref={dialogRef}
      className="pv-dialog w-[min(92vw,460px)]"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={handleCancel}
    >
      {open && (
        <div className="relative overflow-hidden rounded-[28px] border border-white/70 bg-paper-light p-6 shadow-float sm:p-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-coral/15 blur-2xl"
          />
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close dialog"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 hover:text-ink disabled:opacity-40"
          >
            <X aria-hidden="true" className="h-[18px] w-[18px]" />
          </button>

          <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-coral-soft text-[#b43d25]">
            <Trash2 aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
          </div>

          <h1 id={titleId} className="relative mt-5 font-display text-[26px] font-semibold leading-tight tracking-[-0.03em]">
            {title}
          </h1>
          <p id={descriptionId} className="relative mt-2.5 text-[15px] leading-relaxed text-ink-soft">
            {description}
          </p>

          {error && (
            <p
              role="alert"
              className="relative mt-4 flex items-start gap-2 rounded-2xl bg-coral-soft px-3.5 py-3 text-sm leading-snug text-[#8f2e1b]"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </p>
          )}

          <div className="relative mt-7 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <button
              ref={cancelButtonRef}
              type="button"
              autoFocus
              onClick={onCancel}
              disabled={busy}
              className="inline-flex h-12 items-center justify-center rounded-full border border-ink/12 bg-transparent px-5 text-sm font-semibold text-ink transition hover:border-ink/25 hover:bg-ink/[0.04] disabled:opacity-50"
            >
              Keep product
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-coral px-5 text-sm font-semibold text-white shadow-[0_10px_24px_-12px_rgba(255,116,85,0.9)] transition hover:bg-[#f26345] disabled:opacity-60"
            >
              {busy ? (
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 aria-hidden="true" className="h-4 w-4" />
              )}
              {busy ? 'Deleting…' : confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
