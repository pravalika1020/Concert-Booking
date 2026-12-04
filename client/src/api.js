const confirmKeyCache = new Map();

export function getConfirmIdempotencyKey(holdId) {
  if (!confirmKeyCache.has(holdId)) {
    const key =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `confirm-${holdId}-${crypto.randomUUID()}`
        : `confirm-${holdId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    confirmKeyCache.set(holdId, key);
  }
  return confirmKeyCache.get(holdId);
}

export async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    err.details = data.details;
    throw err;
  }
  return data;
}

export function formatCurrency(cents) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format((cents || 0) / 100);
}

export function formatEventDate(iso) {
  if (!iso) return 'Date TBA';
  return new Date(iso).toLocaleString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
