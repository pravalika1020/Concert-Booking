import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import {
  apiFetch,
  formatCountdown,
  formatCurrency,
  formatEventDate,
  getConfirmIdempotencyKey,
} from '../api.js';
import { ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function HoldCheckoutPage({ pushToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [hold, setHold] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch(`/api/holds/${encodeURIComponent(id)}`)
      .then((res) => {
        if (!active) return;
        setHold(res.hold);
        if (res.serverTime) {
          setClockOffsetMs(new Date(res.serverTime).getTime() - Date.now());
        }
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id]);

  async function handleConfirm() {
    setSubmitting(true);
    try {
      const key = getConfirmIdempotencyKey(hold.id);
      const res = await apiFetch(`/api/holds/${encodeURIComponent(hold.id)}/confirm`, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({}),
      });
      pushToast('Booking confirmed!', 'success');
      navigate(`/bookings/${res.booking.id}`);
    } catch (err) {
      pushToast(err.message, 'error');
      // Refresh authoritative hold state (e.g. if server marked it expired)
      apiFetch(`/api/holds/${encodeURIComponent(id)}`)
        .then((res) => {
          setHold(res.hold);
          if (res.serverTime) {
            setClockOffsetMs(new Date(res.serverTime).getTime() - Date.now());
          }
        })
        .catch(() => {});
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelHold() {
    setSubmitting(true);
    try {
      await apiFetch(`/api/holds/${encodeURIComponent(hold.id)}`, { method: 'DELETE' });
      pushToast('Hold cancelled and seats released.', 'info');
      navigate(`/concerts/${hold.concertId}/seats`);
    } catch (err) {
      pushToast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <LoadingScreen label="Loading seat hold..." />;
  if (error) return <ErrorBanner message={error} />;
  if (!hold) return null;

  const expiresAtMs = new Date(hold.expiresAt).getTime();
  const remainingMs = expiresAtMs - (nowMs + clockOffsetMs);
  const isExpired = hold.status === 'expired' || (hold.status === 'active' && remainingMs <= 0);

  return (
    <div className="mx-auto max-w-2xl space-y-6 pb-16">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-5">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Temporary Seat Hold
            </span>
            <h1 className="mt-1 text-2xl font-bold text-white">{hold.concert?.name}</h1>
            <p className="text-sm text-zinc-400">
              {hold.concert?.artist} • {hold.concert?.venue}, {hold.concert?.location}
            </p>
            <p className="text-xs text-zinc-500 mt-1">
              {formatEventDate(hold.concert?.startsAt)}
            </p>
          </div>

          {hold.status === 'active' && !isExpired && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-center">
              <div className="flex items-center justify-center gap-1.5 text-xs font-semibold uppercase text-amber-300">
                <Clock className="h-3.5 w-3.5" /> Hold Expires In
              </div>
              <div className="mt-0.5 font-mono text-2xl font-bold text-amber-200">
                {formatCountdown(remainingMs)}
              </div>
            </div>
          )}
        </div>

        {isExpired && (
          <div className="flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <div className="font-semibold">This hold has expired</div>
              <p className="mt-1 text-rose-200/80">
                The 2-minute hold window passed on the server and your seats were returned to the
                public seat map.
              </p>
              <Link
                to={`/concerts/${hold.concertId}/seats`}
                className="mt-3 inline-block rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                Select Seats Again
              </Link>
            </div>
          </div>
        )}

        {hold.status === 'cancelled' && (
          <div className="flex items-start gap-3 rounded-xl border border-zinc-700 bg-zinc-950 p-4 text-sm text-zinc-300">
            <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-zinc-400" />
            <div>
              <div className="font-semibold">Hold Cancelled</div>
              <p className="mt-1 text-zinc-400">These seats have been returned to inventory.</p>
              <Link
                to={`/concerts/${hold.concertId}/seats`}
                className="mt-3 inline-block rounded-lg border border-zinc-700 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Return to Seat Map
              </Link>
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Held Seats ({hold.seats.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {hold.seats.map((s) => (
              <span
                key={s.id}
                className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm font-semibold text-white"
              >
                {s.seatCode} • {formatCurrency(s.priceCents)}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-800 pt-4">
          <span className="text-sm text-zinc-400">Total Amount</span>
          <span className="text-2xl font-bold text-white">
            {formatCurrency(hold.totalPriceCents)}
          </span>
        </div>

        {hold.status === 'active' && !isExpired && (
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              disabled={submitting}
              onClick={handleCancelHold}
              className="rounded-xl border border-zinc-700 px-4 py-3 text-sm font-semibold text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-45"
            >
              Cancel Hold
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirm}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-45"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              Confirm Booking
            </button>
          </div>
        )}

        <p className="text-xs text-zinc-500">
          Note: The server database clock is authoritative for expiration. Retrying confirmation
          sends an idempotency key so duplicate tickets are never created.
        </p>
      </div>
    </div>
  );
}
