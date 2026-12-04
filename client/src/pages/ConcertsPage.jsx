import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { apiFetch } from '../api.js';
import ConcertCard from '../components/ConcertCard.jsx';
import { EmptyState, ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function ConcertsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [concerts, setConcerts] = useState([]);
  const [allLocations, setAllLocations] = useState([]);
  const [allCategories, setAllCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const q = searchParams.get('q') || '';
  const category = searchParams.get('category') || 'all';
  const location = searchParams.get('location') || 'all';
  const sort = searchParams.get('sort') || 'date_asc';

  useEffect(() => {
    apiFetch('/api/events')
      .then((res) => {
        const list = res.concerts || [];
        setAllCategories([...new Set(list.map((c) => c.category))]);
        setAllLocations([...new Set(list.map((c) => c.location))]);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (category !== 'all') params.set('category', category);
    if (location !== 'all') params.set('location', location);
    if (sort) params.set('sort', sort);

    apiFetch(`/api/events?${params.toString()}`)
      .then((res) => {
        if (active) {
          setConcerts(res.concerts || []);
          setError('');
        }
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
  }, [q, category, location, sort]);

  function updateParam(key, value) {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'all') {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    setSearchParams(next);
  }

  return (
    <div className="space-y-8 pb-16">
      <div>
        <h1 className="text-3xl font-bold text-white">Discover Concerts</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Filter by genre, city, or starting price with live PostgreSQL availability.
        </p>
      </div>

      <div className="grid gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={q}
            onChange={(e) => updateParam('q', e.target.value)}
            placeholder="Search concert or artist..."
            aria-label="Search concerts"
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 py-2 pl-9 pr-3 text-sm text-white focus:border-rose-500 focus:outline-none"
          />
        </div>

        <select
          value={category}
          onChange={(e) => updateParam('category', e.target.value)}
          aria-label="Filter by category"
          className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
        >
          <option value="all">All Categories</option>
          {allCategories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={location}
          onChange={(e) => updateParam('location', e.target.value)}
          aria-label="Filter by city"
          className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
        >
          <option value="all">All Locations</option>
          {allLocations.map((loc) => (
            <option key={loc} value={loc}>
              {loc}
            </option>
          ))}
        </select>

        <select
          value={sort}
          onChange={(e) => updateParam('sort', e.target.value)}
          aria-label="Sort concerts"
          className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
        >
          <option value="date_asc">Sort: Soonest Date</option>
          <option value="price_asc">Sort: Price Low to High</option>
          <option value="price_desc">Sort: Price High to Low</option>
          <option value="availability_desc">Sort: Most Available</option>
        </select>
      </div>

      {loading ? (
        <LoadingScreen label="Fetching concerts..." />
      ) : error ? (
        <ErrorBanner message={error} />
      ) : concerts.length === 0 ? (
        <EmptyState
          title="No matching concerts"
          description="Try clearing your search or selecting a different category or city."
          action={
            <button
              type="button"
              onClick={() => setSearchParams(new URLSearchParams())}
              className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
            >
              Reset Filters
            </button>
          }
        />
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {concerts.map((c) => (
            <ConcertCard key={c.id} concert={c} />
          ))}
        </div>
      )}
    </div>
  );
}
