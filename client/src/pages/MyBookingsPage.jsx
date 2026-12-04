import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Ticket } from 'lucide-react';
import { apiFetch, formatCountdown, formatCurrency, formatEventDate } from '../api.js';
import { EmptyState, ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function MyBookingsPage({ pushToast }) {
  const [holds, setHolds] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const expiredSyncRef = useRef(false);

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch('/api/bookings/me');
      setHolds(res.holds || []);
      setBookings(res.bookings || []);
      if (res.serverTime) {
        setClockOffsetMs(new Date(res.serverTime).getTime() - Date.now());
      }
      expiredSyncRef.current = false;
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const tick = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(tick);
  }, [loadData]);

  const calibratedNowMs = nowMs + clockOffsetMs;

  useEffect(() => {
    if (expiredSyncRef.current) return;
    const anyJustExpired = holds.some(
      (h) => h.status === 'active' && new Date(h.expiresAt).getTime() <= calibratedNowMs
    );
    if (anyJustExpired) {
      expiredSyncRef.current = true;
      loadData();
    }
  }, [holds, calibratedNowMs, loadData]);

  async function handleCancelHold(holdId) {
    setBusyId(holdId);
    try {
      await apiFetch(`/api/holds/${encodeURIComponent(holdId)}`, { method: 'DELETE' });
      pushToast('Hold cancelled and seats released.', 'info');
      await loadData();
    } catch (err) {
      pushToast(err.message, 'error');
      await loadData();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancelBooking(bookingId) {
    setBusyId(bookingId);
    try {
      await apiFetch(`/api/bookings/${encodeURIComponent(bookingId)}`, { method: 'DELETE' });
      pushToast('Booking cancelled and seats returned to inventory.', 'info');
      await loadData();
    } catch (err) {
      pushToast(err.message, 'error');
      await loadData();
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <LoadingScreen label="Loading your bookings..." />;
  if (error) return <ErrorBanner message={error} />;

  const activeHolds = holds.filter(
    (h) => h.status === 'active' && new Date(h.expiresAt).getTime() > calibratedNowMs
  );
  const upcomingBookings = bookings.filter(
    (b) => b.status === 'confirmed' && new Date(b.concert?.startsAt).getTime() >= calibratedNowMs
  );
  const previousBookings = bookings.filter(
    (b) => b.status === 'cancelled' || new Date(b.concert?.startsAt).getTime() < calibratedNowMs
  );
  const pastHolds = holds.filter((h) => h.status === 'expired' || h.status === 'cancelled');

  return (
    <div className="space-y-10 pb-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white">My Bookings &amp; Active Holds</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Manage your active seat holds, upcoming concert tickets, and past reservations.
          </p>
        </div>
        <Link
          to="/concerts"
          className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
        >
          Browse Concerts
        </Link>
      </div>

      {/* Active Holds */}
      <section className="space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-wider text-amber-400">
          Active Holds ({activeHolds.length})
        </h2>
        {activeHolds.length === 0 ? (
          <EmptyState
            title="No active seat holds"
            description="Select seats on any concert to start a 2-minute hold."
          />
        ) : (
          <div className="grid gap-4">
            {activeHolds.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/30 bg-zinc-900 p-5"
              >
                <div className="space-y-1">
                  <div className="text-base font-bold text-white">{h.concert?.name}</div>
                  <div className="text-sm text-zinc-400">
                    Seats: <strong className="text-white">{h.seats.map((s) => s.seatCode).join(', ')}</strong> •{' '}
                    {formatCurrency(h.totalPriceCents)}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {h.concert?.venue}, {h.concert?.location}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-mono text-sm font-bold text-amber-200">
                    <Clock className="h-4 w-4" />
                    {formatCountdown(new Date(h.expiresAt).getTime() - calibratedNowMs)}
                  </span>
                  <Link
                    to={`/holds/${h.id}`}
                    className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-zinc-950 hover:bg-emerald-400"
                  >
                    Confirm Hold
                  </Link>
                  <button
                    type="button"
                    disabled={busyId === h.id}
                    onClick={() => handleCancelHold(h.id)}
                    className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/10"
                  >
                    Cancel Hold
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Upcoming Confirmed Bookings */}
      <section className="space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-400">
          Upcoming Bookings ({upcomingBookings.length})
        </h2>
        {upcomingBookings.length === 0 ? (
          <EmptyState
            title="No upcoming confirmed bookings"
            description="Confirmed concert passes will appear here."
          />
        ) : (
          <div className="grid gap-4">
            {upcomingBookings.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-5"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Ticket className="h-4 w-4 text-rose-400" />
                    <span className="font-mono text-xs font-bold text-rose-400">
                      {b.bookingRef}
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                      Confirmed
                    </span>
                  </div>
                  <div className="text-base font-bold text-white">{b.concert?.name}</div>
                  <div className="text-sm text-zinc-400">
                    Seats: <strong className="text-white">{b.seats.map((s) => s.seatCode).join(', ')}</strong> •{' '}
                    {formatCurrency(b.totalPriceCents)} • {formatEventDate(b.concert?.startsAt)}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/bookings/${b.id}`}
                    className="rounded-lg border border-zinc-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
                  >
                    View Ticket
                  </Link>
                  <button
                    type="button"
                    disabled={busyId === b.id}
                    onClick={() => handleCancelBooking(b.id)}
                    className="rounded-lg border border-rose-500/40 px-3.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/10"
                  >
                    Cancel Booking
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Previous Bookings & Expired/Cancelled Holds */}
      {(previousBookings.length > 0 || pastHolds.length > 0) && (
        <section className="space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
            Previous &amp; Cancelled History
          </h2>
          <div className="grid gap-3">
            {previousBookings.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 text-sm"
              >
                <div>
                  <span className="font-mono text-xs text-zinc-400 mr-2">{b.bookingRef}</span>
                  <strong className="text-white">{b.concert?.name}</strong> —{' '}
                  <span className="text-zinc-400">{b.seats.map((s) => s.seatCode).join(', ')}</span>
                </div>
                <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs uppercase text-zinc-400">
                  {b.status}
                </span>
              </div>
            ))}
            {pastHolds.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 text-sm"
              >
                <div>
                  <span className="text-xs text-zinc-500 mr-2">Hold</span>
                  <strong className="text-white">{h.concert?.name}</strong> —{' '}
                  <span className="text-zinc-400">{h.seats.map((s) => s.seatCode).join(', ')}</span>
                </div>
                <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-xs uppercase text-zinc-400">
                  {h.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
