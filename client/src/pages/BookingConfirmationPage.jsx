import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Calendar, CheckCircle2, MapPin, Ticket, XCircle } from 'lucide-react';
import { apiFetch, formatCurrency, formatEventDate } from '../api.js';
import { ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function BookingConfirmationPage({ pushToast }) {
  const { id } = useParams();
  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch(`/api/bookings/${encodeURIComponent(id)}`)
      .then((res) => {
        if (active) setBooking(res.booking);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function handleCancel() {
    setCancelling(true);
    try {
      const res = await apiFetch(`/api/bookings/${encodeURIComponent(booking.id)}`, {
        method: 'DELETE',
      });
      setBooking((prev) => ({ ...prev, status: res.booking.status }));
      pushToast('Booking cancelled and seats returned to inventory.', 'info');
    } catch (err) {
      pushToast(err.message, 'error');
    } finally {
      setCancelling(false);
    }
  }

  if (loading) return <LoadingScreen label="Loading booking details..." />;
  if (error) return <ErrorBanner message={error} />;
  if (!booking) return null;

  const isConfirmed = booking.status === 'confirmed';

  return (
    <div className="mx-auto max-w-2xl space-y-6 pb-16">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-5">
          <div className="flex items-start gap-3">
            {isConfirmed ? (
              <CheckCircle2 className="mt-1 h-7 w-7 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="mt-1 h-7 w-7 shrink-0 text-zinc-400" />
            )}
            <div>
              <span
                className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold uppercase ${
                  isConfirmed
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-zinc-800 text-zinc-400'
                }`}
              >
                {booking.status}
              </span>
              <h1 className="mt-1 text-2xl font-bold text-white">
                {isConfirmed ? 'Booking Confirmed' : 'Booking Cancelled'}
              </h1>
              <p className="text-sm text-zinc-400">
                {isConfirmed
                  ? 'Your seats are officially reserved. Show your booking reference at venue entry.'
                  : 'This booking was cancelled and its seats were returned to inventory.'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2 text-right">
            <div className="text-[11px] uppercase text-zinc-500">Booking Reference</div>
            <div className="font-mono text-lg font-bold text-rose-400">{booking.bookingRef}</div>
          </div>
        </div>

        <div className="grid gap-4 rounded-xl border border-zinc-800 bg-zinc-950 p-5 sm:grid-cols-2">
          <div>
            <div className="text-xs uppercase text-zinc-500">Concert</div>
            <div className="font-semibold text-white">{booking.concert?.name}</div>
            <div className="text-sm text-rose-400">{booking.concert?.artist}</div>
          </div>
          <div className="space-y-1 text-sm text-zinc-300">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-zinc-500" />
              <span>{formatEventDate(booking.concert?.startsAt)}</span>
            </div>
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-zinc-500" />
              <span>
                {booking.concert?.venue}, {booking.concert?.location}
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            <Ticket className="h-4 w-4" /> Reserved Seats ({booking.seats.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {booking.seats.map((s) => (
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
            {formatCurrency(booking.totalPriceCents)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <Link
            to="/my-bookings"
            className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-500"
          >
            Go to My Bookings
          </Link>

          {isConfirmed && (
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancel}
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-sm font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-45"
            >
              {cancelling ? 'Cancelling...' : 'Cancel Booking'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
