import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const TONES = {
  success: {
    icon: CheckCircle2,
    shell: 'border-lime/30 bg-forest text-paper',
    badge: 'bg-lime text-ink',
  },
  error: {
    icon: AlertCircle,
    shell: 'border-coral/40 bg-[#2a1713] text-paper',
    badge: 'bg-coral text-white',
  },
  info: {
    icon: Info,
    shell: 'border-white/15 bg-forest text-paper',
    badge: 'bg-paper text-ink',
  },
};

export default function ToastRegion({ toast, onDismiss }) {
  const tone = toast ? TONES[toast.tone] || TONES.info : null;
  const Icon = tone?.icon;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-end px-5 sm:px-8"
      aria-live="polite"
      aria-atomic="true"
    >
      {toast && (
        <div
          key={toast.id}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className={`toast-enter pointer-events-auto flex w-full max-w-[430px] items-start gap-3 rounded-[22px] border p-3 pr-2 shadow-float ${tone.shell}`}
        >
          <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone.badge}`}>
            <Icon aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={2.2} />
          </span>
          <div className="min-w-0 flex-1 py-0.5">
            <p className="text-sm font-semibold leading-snug">{toast.title}</p>
            {toast.message && (
              <p className="mt-0.5 text-[13px] leading-relaxed text-paper/65">{toast.message}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-paper/60 transition hover:bg-white/10 hover:text-paper"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
