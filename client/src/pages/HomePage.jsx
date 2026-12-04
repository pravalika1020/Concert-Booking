import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Calendar, MapPin, Search, ShieldCheck, Ticket } from 'lucide-react';
import { apiFetch, formatCurrency, formatEventDate } from '../api.js';
import ConcertCard from '../components/ConcertCard.jsx';
import { EmptyState, ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function HomePage({ user }) {
  const [concerts, setConcerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    apiFetch('/api/events')
      .then((res) => {
        if (active) setConcerts(res.concerts || []);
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
  }, []);

  const featured = concerts[0] || null;
  const categories = [...new Set(concerts.map((c) => c.category))];
  const trending = [...concerts]
    .sort((a, b) => a.availableCount / a.totalCapacity - b.availableCount / b.totalCapacity)
    .slice(0, 3);

  function handleSearch(e) {
    e.preventDefault();
    const q = search.trim();
    navigate(q ? `/concerts?q=${encodeURIComponent(q)}` : '/concerts');
  }

  return (
    <div className="space-y-12 pb-16">
      {/* Hero / Featured Concert */}
      {loading ? (
        <LoadingScreen label="Loading live concerts..." />
      ) : error ? (
        <ErrorBanner message={error} />
      ) : featured ? (
        <section className="relative overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900">
          <div className="grid items-center lg:grid-cols-12">
            <div className="p-7 sm:p-10 lg:col-span-7">
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-semibold text-rose-300">
                <Ticket className="h-3.5 w-3.5" /> Featured Concert • {featured.category}
              </div>
              <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                {featured.name}
              </h1>
              <p className="mt-2 text-lg font-medium text-rose-400">{featured.artist}</p>
              <p className="mt-3 max-w-2xl text-sm text-zinc-300">{featured.description}</p>

              <div className="mt-5 flex flex-wrap gap-4 text-sm text-zinc-300">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-zinc-400" />
                  {formatEventDate(featured.startsAt)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-zinc-400" />
                  {featured.venue}, {featured.location}
                </span>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-4">
                <Link
                  to={`/concerts/${featured.id}/seats`}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-500"
                >
                  Select Seats ({formatCurrency(featured.ticketPriceCents)}+)
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <span className="text-sm font-medium text-emerald-400">
                  {featured.availableCount} of {featured.totalCapacity} seats available
                </span>
              </div>
            </div>

            <div className="h-64 w-full bg-zinc-800 lg:col-span-5 lg:h-full">
              {featured.posterUrl && (
                <img
                  src={featured.posterUrl}
                  alt={featured.name}
                  className="h-full w-full object-cover"
                />
              )}
            </div>
          </div>
        </section>
      ) : (
        <EmptyState
          title="No concerts scheduled yet"
          description="Sign in as an organizer to publish the first concert event."
          action={
            !user && (
              <Link
                to="/auth?mode=register"
                className="inline-block rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white"
              >
                Create Account
              </Link>
            )
          }
        />
      )}

      {/* Search + Categories */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <form onSubmit={handleSearch} className="flex flex-1 gap-2 max-w-xl">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by concert, artist, venue, or city..."
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 py-2.5 pl-10 pr-4 text-sm text-white placeholder-zinc-500 focus:border-rose-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-zinc-200"
            >
              Search
            </button>
          </form>

          <div className="flex flex-wrap gap-2">
            {categories.map((cat) => (
              <Link
                key={cat}
                to={`/concerts?category=${encodeURIComponent(cat)}`}
                className="rounded-full border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-rose-500 hover:text-white"
              >
                {cat}
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Upcoming Concerts */}
      {concerts.length > 0 && (
        <section className="space-y-5">
          <div className="flex items-end justify-between">
            <div>
              <h2 className="text-2xl font-bold text-white">Upcoming Concerts</h2>
              <p className="text-sm text-zinc-400">
                Real-time seat availability backed by PostgreSQL transactions.
              </p>
            </div>
            <Link
              to="/concerts"
              className="inline-flex items-center gap-1 text-sm font-semibold text-rose-400 hover:text-rose-300"
            >
              Browse all <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {concerts.slice(0, 6).map((c) => (
              <ConcertCard key={c.id} concert={c} />
            ))}
          </div>
        </section>
      )}

      {/* Trending / Filling Fast */}
      {trending.length > 0 && (
        <section className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold text-white">Trending Events</h2>
            <p className="text-sm text-zinc-400">Events with the highest seat demand right now.</p>
          </div>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {trending.map((c) => (
              <ConcertCard key={c.id} concert={c} />
            ))}
          </div>
        </section>
      )}

      {/* Trust Callout */}
      <section className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-6 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-emerald-400" />
          <div>
            <h3 className="text-base font-semibold text-white">
              ConcertBooking — Book Your Seat. Experience the Moment.
            </h3>
            <p className="text-sm text-zinc-400">
              Your selected seats are locked in PostgreSQL while you review, and confirmation is
              idempotent against network retries.
            </p>
          </div>
        </div>
        {!user && (
          <Link
            to="/auth?mode=register"
            className="shrink-0 rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800"
          >
            Sign in / Register
          </Link>
        )}
      </section>
    </div>
  );
}
