import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Calendar, Clock, MapPin, ShieldCheck, Ticket } from 'lucide-react';
import { apiFetch, apiUrl, formatCurrency, formatEventDate } from '../api.js';
import { ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function ConcertDetailPage() {
  const { id } = useParams();
  const [concert, setConcert] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadConcert = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/events/${encodeURIComponent(id)}`);
      setConcert(res.concert);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    loadConcert();

    let source = null;
    if (typeof EventSource !== 'undefined') {
      source = new EventSource(apiUrl('/api/events/stream'), { withCredentials: true });
      source.addEventListener('inventory', (event) => {
        try {
          const payload = JSON.parse(event.data || '{}');
          if (!payload.concertId || payload.concertId === id) {
            loadConcert();
          }
        } catch {
          loadConcert();
        }
      });
      source.onerror = () => {
        // Guests who are unauthenticated receive 401 on stream; close quietly without noisy retries.
        source?.close();
      };
    }

    return () => {
      if (source) source.close();
    };
  }, [id, loadConcert]);

  if (loading) return <LoadingScreen label="Loading concert details..." />;
  if (error) return <ErrorBanner message={error} />;
  if (!concert) return null;

  const soldOut = concert.availableCount === 0;

  return (
    <div className="space-y-8 pb-16">
      <Link
        to="/concerts"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-400 hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" /> Back to concerts
      </Link>

      <div className="grid gap-8 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900">
            {concert.posterUrl ? (
              <img
                src={concert.posterUrl}
                alt={concert.name}
                className="aspect-[4/3] w-full object-cover"
              />
            ) : (
              <div className="flex aspect-[4/3] items-center justify-center text-zinc-500">
                No poster available
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6 lg:col-span-7">
          <div>
            <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-semibold text-rose-300">
              {concert.category}
            </span>
            <h1 className="mt-3 text-3xl font-extrabold text-white">{concert.name}</h1>
            <p className="mt-1 text-lg font-medium text-rose-400">{concert.artist}</p>
          </div>

          <div className="grid gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 sm:grid-cols-2">
            <div className="flex items-start gap-3">
              <Calendar className="mt-0.5 h-5 w-5 text-zinc-400" />
              <div>
                <div className="text-xs uppercase text-zinc-500">Date &amp; Time</div>
                <div className="text-sm font-medium text-white">
                  {formatEventDate(concert.startsAt)}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 text-zinc-400" />
              <div>
                <div className="text-xs uppercase text-zinc-500">Venue</div>
                <div className="text-sm font-medium text-white">
                  {concert.venue}, {concert.location}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Ticket className="mt-0.5 h-5 w-5 text-zinc-400" />
              <div>
                <div className="text-xs uppercase text-zinc-500">Ticket Pricing</div>
                <div className="text-sm font-medium text-white">
                  From {formatCurrency(concert.ticketPriceCents)} per seat
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 text-emerald-400" />
              <div>
                <div className="text-xs uppercase text-zinc-500">Live Availability</div>
                <div className="text-sm font-semibold text-emerald-400">
                  {concert.availableCount} / {concert.totalCapacity} seats available
                </div>
              </div>
            </div>
          </div>

          <div>
            <h2 className="text-base font-semibold text-white">About this Concert</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-300">
              {concert.description || 'Live concert event with reserved numbered seating.'}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 text-xs text-zinc-400 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-zinc-200">
              <Clock className="h-4 w-4 text-amber-400" /> Booking Rules
            </div>
            <p>• Select specific numbered seats (e.g. A1, A2) on the interactive seat map.</p>
            <p>• Selected seats are held exclusively for 120 seconds while you confirm.</p>
            <p>• Unconfirmed holds expire automatically and return seats to other attendees.</p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Link
              to={`/concerts/${concert.id}/seats`}
              className={`rounded-xl px-6 py-3 text-sm font-semibold transition ${
                soldOut
                  ? 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                  : 'bg-rose-600 text-white hover:bg-rose-500'
              }`}
            >
              {soldOut ? 'Inspect Seat Map (Sold Out)' : 'Book Tickets — Choose Seats'}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
