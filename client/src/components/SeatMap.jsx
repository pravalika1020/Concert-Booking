import React from 'react';
import { Check, Clock, Lock } from 'lucide-react';
import { formatCurrency } from '../api.js';

export default function SeatMap({ seats, selectedIds, onToggleSeat }) {
  // Group seats by rowLabel preserving server order
  const rows = [];
  const byRow = new Map();
  const priceSet = new Set();
  for (const seat of seats) {
    priceSet.add(seat.priceCents);
    if (!byRow.has(seat.rowLabel)) {
      const list = [];
      byRow.set(seat.rowLabel, list);
      rows.push([seat.rowLabel, list]);
    }
    byRow.get(seat.rowLabel).push(seat);
  }
  const hasTieredPricing = priceSet.size > 1;
  const frontRowPrice = rows[0]?.[1]?.[0]?.priceCents;
  const standardRowPrice = rows[1]?.[1]?.[0]?.priceCents;

  return (
    <div className="space-y-6">
      {/* Stage Indicator */}
      <div className="mx-auto max-w-xl text-center">
        <div className="rounded-t-full border border-zinc-700 bg-zinc-900 py-2.5 text-xs font-bold uppercase tracking-[0.25em] text-zinc-300 shadow-inner">
          STAGE — FRONT FACING
        </div>
        {hasTieredPricing && frontRowPrice && standardRowPrice && (
          <p className="mt-2 text-xs text-zinc-400">
            Front Row A: <span className="font-semibold text-amber-300">{formatCurrency(frontRowPrice)}</span>{' '}
            • Standard Rows: <span className="font-semibold text-zinc-200">{formatCurrency(standardRowPrice)}</span>
          </p>
        )}
      </div>

      {/* Seat Legend (Color + Icon + Text Label for Accessibility) */}
      <div
        className="flex flex-wrap items-center justify-center gap-4 text-xs text-zinc-300"
        aria-label="Seat status legend"
      >
        <div className="flex items-center gap-1.5">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-emerald-500/60 bg-emerald-500/15 text-[10px] font-bold text-emerald-300">
            1
          </span>
          <span>Available</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-blue-400 bg-blue-600 text-white">
            <Check className="h-3 w-3" />
          </span>
          <span>Selected</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-amber-400/70 bg-amber-500/20 text-amber-300">
            <Clock className="h-3 w-3" />
          </span>
          <span>Temporarily Held</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-zinc-700 bg-zinc-800 text-zinc-500">
            <Lock className="h-3 w-3" />
          </span>
          <span>Booked / Unavailable</span>
        </div>
      </div>

      {/* Interactive Rows */}
      <div className="overflow-x-auto pb-2">
        <div className="mx-auto flex min-w-max flex-col items-center gap-2.5">
          {rows.map(([rowLabel, rowSeats]) => (
            <div key={rowLabel} className="flex items-center gap-2">
              <span className="w-6 text-right text-xs font-bold text-zinc-400">{rowLabel}</span>
              <div className="flex items-center gap-2">
                {rowSeats.map((seat) => {
                  const isSelected = selectedIds.includes(seat.id);
                  const isAvailable = seat.status === 'available';
                  const isHeld = seat.status === 'held';
                  const isBooked = seat.status === 'booked';

                  let styleClass =
                    'border-zinc-700 bg-zinc-800 text-zinc-500 cursor-not-allowed';
                  if (isSelected) {
                    styleClass =
                      'border-blue-400 bg-blue-600 text-white ring-2 ring-blue-400/40 cursor-pointer';
                  } else if (isAvailable) {
                    styleClass =
                      'border-emerald-500/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/30 cursor-pointer';
                  } else if (isHeld) {
                    styleClass = seat.heldByMe
                      ? 'border-amber-400 bg-amber-500/30 text-amber-200 cursor-not-allowed'
                      : 'border-amber-500/60 bg-amber-500/15 text-amber-300 cursor-not-allowed';
                  }

                  const statusLabel = isSelected
                    ? 'Selected'
                    : isAvailable
                      ? 'Available'
                      : isHeld
                        ? seat.heldByMe
                          ? 'Held by you'
                          : 'Temporarily held'
                        : 'Booked';

                  return (
                    <button
                      key={seat.id}
                      type="button"
                      disabled={!isAvailable && !isSelected}
                      onClick={() => onToggleSeat(seat)}
                      aria-pressed={isSelected}
                      aria-label={`Seat ${seat.seatCode}, ${statusLabel}, ${formatCurrency(seat.priceCents)}`}
                      title={`${seat.seatCode} • ${statusLabel} • ${formatCurrency(seat.priceCents)}`}
                      className={`flex h-10 w-10 flex-col items-center justify-center rounded-lg border text-[11px] font-semibold transition focus:outline-none focus:ring-2 focus:ring-rose-400 ${styleClass}`}
                    >
                      {isSelected ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span className="leading-none">{seat.seatCode}</span>
                        </>
                      ) : isHeld ? (
                        <>
                          <Clock className="h-3 w-3" />
                          <span className="leading-none">{seat.seatCode}</span>
                        </>
                      ) : isBooked ? (
                        <>
                          <Lock className="h-3 w-3" />
                          <span className="leading-none">{seat.seatCode}</span>
                        </>
                      ) : (
                        <span>{seat.seatCode}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <span className="w-6 text-left text-xs font-bold text-zinc-400">{rowLabel}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
