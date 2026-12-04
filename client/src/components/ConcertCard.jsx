import React from 'react';
import { Link } from 'react-router-dom';
import { Calendar, MapPin, Music2 } from 'lucide-react';
import { formatCurrency, formatEventDate } from '../api.js';

export default function ConcertCard({ concert }) {
  const soldOut = concert.availableCount === 0;
  const lowSeats = !soldOut && concert.availableCount <= Math.max(4, concert.totalCapacity * 0.2);

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/70 transition hover:border-zinc-700">
      <Link to={`/concerts/${concert.id}`} className="relative aspect-[16/10] w-full overflow-hidden bg-zinc-800">
        {concert.posterUrl ? (
          <img
            src={concert.posterUrl}
            alt={`${concert.name} poster`}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-zinc-800 text-zinc-500">
            <Music2 className="h-10 w-10" />
          </div>
        )}
        <div className="absolute left-3 top-3 rounded-full bg-zinc-950/85 px-2.5 py-1 text-xs font-medium text-zinc-200 backdrop-blur">
          {concert.category}
        </div>
        <div
          className={`absolute right-3 top-3 rounded-full px-2.5 py-1 text-xs font-semibold backdrop-blur ${
            soldOut
              ? 'bg-zinc-900/90 text-zinc-400'
              : lowSeats
                ? 'bg-amber-500/90 text-zinc-950'
                : 'bg-emerald-500/90 text-zinc-950'
          }`}
        >
          {soldOut ? 'Sold Out' : `${concert.availableCount} seats left`}
        </div>
      </Link>

      <div className="flex flex-1 flex-col p-5">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-rose-400">
          {concert.artist}
        </div>
        <Link to={`/concerts/${concert.id}`}>
          <h3 className="mb-2 text-lg font-bold text-white group-hover:text-rose-400 transition">
            {concert.name}
          </h3>
        </Link>

        <div className="space-y-1.5 text-sm text-zinc-400">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 shrink-0 text-zinc-500" />
            <span>{formatEventDate(concert.startsAt)}</span>
          </div>
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-zinc-500" />
            <span>
              {concert.venue}, {concert.location}
            </span>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-zinc-800 pt-4">
          <div>
            <span className="block text-[11px] uppercase tracking-wider text-zinc-500">
              Starting from
            </span>
            <span className="text-base font-bold text-white">
              {formatCurrency(concert.ticketPriceCents)}
            </span>
          </div>
          <Link
            to={`/concerts/${concert.id}`}
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500"
          >
            {soldOut ? 'View Details' : 'Book Seats'}
          </Link>
        </div>
      </div>
    </article>
  );
}
