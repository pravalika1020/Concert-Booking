import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Clock, Loader2 } from 'lucide-react';
import { apiFetch, apiUrl, formatCurrency, formatEventDate } from '../api.js';
import SeatMap from '../components/SeatMap.jsx';
import { ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function SeatSelectionPage({ user, pushToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const loadAvailability = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/events/${encodeURIComponent(id)}/availability`);
      setData(res);
      // Deselect any seat that became unavailable concurrently
      const availableSet = new Set(
        res.seats.filter((s) => s.status === 'available').map((s) => s.id)
      );
      setSelectedIds((prev) => prev.filter((sid) => availableSet.has(sid)));
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadAvailability();

    let source = null;
    if (user && typeof EventSource !== 'undefined') {
      source = new EventSource(apiUrl('/api/events/stream'), { withCredentials: true });
      source.addEventListener('inventory', (event) => {
        try {
          const payload = JSON.parse(event.data || '{}');
          if (!payload.concertId || payload.concertId === id) {
            loadAvailability();
          }
        } catch {
          loadAvailability();
        }
      });
    }

    const timer = setInterval(() => {
      loadAvailability();
    }, 4000);

    return () => {
      if (source) source.close();
      clearInterval(timer);
    };
  }, [id, user, loadAvailability]);

  function handleToggleSeat(seat) {
    if (seat.status !== 'available') return;
    if (!selectedIds.includes(seat.id) && selectedIds.length >= 20) {
      pushToast('You can hold up to 20 seats per reservation.', 'info');
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(seat.id) ? prev.filter((x) => x !== seat.id) : [...prev, seat.id]
    );
  }

  async function handleHoldSeats() {
    if (selectedIds.length === 0) return;
    if (!user) {
      pushToast('Please sign in to hold seats.', 'info');
      navigate(`/auth?mode=login&redirect=${encodeURIComponent(`/concerts/${id}/seats`)}`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch(`/api/events/${encodeURIComponent(id)}/holds`, {
        method: 'POST',
        body: JSON.stringify({ seatIds: selectedIds, ttlSeconds: 120 }),
      });
      pushToast('Seats held for 2 minutes! Complete your confirmation.', 'success');
      navigate(`/holds/${res.hold.id}`);
    } catch (err) {
      pushToast(err.message, 'error');
      await loadAvailability();
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <LoadingScreen label="Loading live seat map..." />;
  if (error) return <ErrorBanner message={error} />;
  if (!data) return null;

  const { concert, seats } = data;
  const selectedSeats = seats.filter((s) => selectedIds.includes(s.id));
  const totalPriceCents = selectedSeats.reduce((sum, s) => sum + s.priceCents, 0);

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            to={`/concerts/${concert.id}`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" /> Back to concert details
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-white">{concert.name}</h1>
          <p className="text-sm text-zinc-400">
            {concert.artist} • {concert.venue}, {concert.location} • {formatEventDate(concert.startsAt)}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-right">
          <div className="text-xs uppercase text-zinc-500">Available</div>
          <div className="text-lg font-bold text-emerald-400">
            {concert.availableCount} / {concert.totalCapacity}
          </div>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-12">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 lg:col-span-8">
          <SeatMap seats={seats} selectedIds={selectedIds} onToggleSeat={handleToggleSeat} />
        </div>

        <aside className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-6 lg:col-span-4 lg:self-start">
          <h2 className="text-lg font-bold text-white">Your Selection</h2>

          {selectedSeats.length === 0 ? (
            <p className="text-sm text-zinc-400">
              Click any green available seat on the map to select it.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {selectedSeats.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleToggleSeat(s)}
                  className="rounded-lg border border-blue-400/50 bg-blue-600/20 px-2.5 py-1 text-xs font-semibold text-blue-200 hover:bg-blue-600/30"
                  title="Click to remove seat"
                >
                  {s.seatCode} • {formatCurrency(s.priceCents)} ✕
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2 border-t border-zinc-800 pt-4 text-sm">
            <div className="flex justify-between text-zinc-400">
              <span>Selected seats</span>
              <span className="font-semibold text-white">{selectedSeats.length} / 20 max</span>
            </div>
            <div className="flex justify-between text-base font-bold text-white">
              <span>Total price</span>
              <span>{formatCurrency(totalPriceCents)}</span>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-zinc-950 p-3 text-xs text-zinc-400">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Clicking Continue creates a 120-second database hold. Seats remain reserved only
              until the server expiration time.
            </span>
          </div>

          <button
            type="button"
            disabled={selectedSeats.length === 0 || submitting}
            onClick={handleHoldSeats}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {user ? 'Continue — Hold Selected Seats' : 'Sign In to Hold Selected Seats'}
          </button>
        </aside>
      </div>
    </div>
  );
}
