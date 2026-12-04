import React from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';

export function LoadingScreen({ label = 'Loading...' }) {
  return (
    <div className="flex min-h-[45vh] flex-col items-center justify-center gap-3 text-zinc-400">
      <Loader2 className="h-7 w-7 animate-spin text-rose-500" />
      <p className="text-sm">{label}</p>
    </div>
  );
}

export function ErrorBanner({ message, action }) {
  return (
    <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-rose-500/40 bg-rose-950/30 p-5 sm:flex-row sm:items-center">
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
        <p className="text-sm text-rose-200">{message}</p>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, description, action }) {
  return (
    <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-10 text-center">
      <h3 className="text-base font-semibold text-white">{title}</h3>
      {description && <p className="mt-1 text-sm text-zinc-400">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ToastContainer({ toasts }) {
  return (
    <div className="fixed bottom-5 right-5 z-50 flex max-w-sm flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg ${
            t.type === 'error'
              ? 'border-rose-500/50 bg-zinc-900 text-rose-200'
              : t.type === 'success'
                ? 'border-emerald-500/50 bg-zinc-900 text-emerald-200'
                : 'border-zinc-700 bg-zinc-900 text-zinc-200'
          }`}
        >
          {t.type === 'error' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          ) : t.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          )}
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
