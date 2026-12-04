import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Edit3, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiFetch, formatCurrency, formatEventDate } from '../api.js';
import { EmptyState, ErrorBanner, LoadingScreen } from '../components/StatusUI.jsx';

export default function OrganizerDashboardPage({ user, pushToast }) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);

  const loadSummary = useCallback(async () => {
    try {
      const res = await apiFetch('/api/events/organizer/summary');
      setSummary(res);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.role === 'organizer') {
      loadSummary();
    } else {
      setLoading(false);
    }
  }, [user, loadSummary]);

  if (!user || user.role !== 'organizer') {
    return (
      <ErrorBanner message="Organiser access required. Sign in with an organiser account to create and manage concerts." />
    );
  }

  async function handleSave(e) {
    e.preventDefault();
    try {
      const payload = {
        name: modal.name,
        artist: modal.artist,
        category: modal.category,
        venue: modal.venue,
        location: modal.location,
        posterUrl: modal.posterUrl,
        description: modal.description,
        startsAt: new Date(modal.startsAt).toISOString(),
        ticketPriceCents: Math.round(Number(modal.ticketPriceRupees) * 100),
      };

      if (modal.mode === 'create') {
        payload.totalCapacity = Number(modal.totalCapacity);
        payload.seatsPerRow = Number(modal.seatsPerRow);
        await apiFetch('/api/events', { method: 'POST', body: JSON.stringify(payload) });
        pushToast('Concert created with numbered seats!', 'success');
      } else {
        await apiFetch(`/api/events/${encodeURIComponent(modal.id)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        pushToast('Concert details updated.', 'success');
      }
      setModal(null);
      await loadSummary();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }

  async function handleReconcile(concertId) {
    try {
      const rec = await apiFetch(`/api/events/${encodeURIComponent(concertId)}/reconcile`);
      pushToast(
        rec.reconciled
          ? `Reconciled: ${rec.availableSeats} avail + ${rec.activeHeldSeats} held + ${rec.confirmedBookedSeats} booked = ${rec.totalCapacity}.`
          : 'Reconciliation mismatch detected!',
        rec.reconciled ? 'success' : 'error'
      );
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }

  async function handleDelete(concert) {
    if (!window.confirm(`Delete "${concert.name}"? This is allowed only when there are no active holds or confirmed bookings.`)) {
      return;
    }
    try {
      await apiFetch(`/api/events/${encodeURIComponent(concert.id)}`, { method: 'DELETE' });
      pushToast('Concert deleted.', 'info');
      await loadSummary();
    } catch (err) {
      pushToast(err.message, 'error');
    }
  }

  if (loading) return <LoadingScreen label="Loading organiser dashboard..." />;
  if (error) return <ErrorBanner message={error} />;

  const { totals, concerts } = summary;

  return (
    <div className="space-y-8 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white">ConcertBooking Organiser Dashboard</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Create concerts, track booked vs. available seats, and verify database reconciliation.
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            setModal({
              mode: 'create',
              name: '',
              artist: '',
              category: 'Live Music',
              venue: '',
              location: '',
              posterUrl: '',
              description: '',
              startsAt: '2026-12-30T20:00',
              ticketPriceRupees: 1500,
              totalCapacity: 30,
              seatsPerRow: 10,
            })
          }
          className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-500"
        >
          <Plus className="h-4 w-4" /> Create Concert
        </button>
      </div>

      {/* Summary KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="text-xs uppercase text-zinc-500">Total Capacity</div>
          <div className="mt-1 text-2xl font-bold text-white">{totals.totalCapacity} seats</div>
          <div className="text-xs text-zinc-400">{totals.concertsCount} concerts</div>
        </div>
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="text-xs uppercase text-zinc-500">Booked Seats</div>
          <div className="mt-1 text-2xl font-bold text-emerald-400">
            {totals.confirmedBookedCount}
          </div>
          <div className="text-xs text-zinc-400">{totals.activeHeldCount} temporarily held</div>
        </div>
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="text-xs uppercase text-zinc-500">Available Seats</div>
          <div className="mt-1 text-2xl font-bold text-white">{totals.availableCount}</div>
          <div className="text-xs text-zinc-400">Live inventory</div>
        </div>
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="text-xs uppercase text-zinc-500">Confirmed Revenue</div>
          <div className="mt-1 text-2xl font-bold text-amber-300">
            {formatCurrency(totals.confirmedRevenueCents)}
          </div>
          <div className="text-xs text-zinc-400">From confirmed bookings</div>
        </div>
      </div>

      {concerts.length === 0 ? (
        <EmptyState
          title="No concerts created yet"
          description="Click Create Concert above to publish your first event with numbered seats."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-zinc-800 bg-zinc-950 text-xs uppercase text-zinc-400">
                <tr>
                  <th className="px-5 py-3.5">Concert</th>
                  <th className="px-5 py-3.5">Date &amp; Venue</th>
                  <th className="px-5 py-3.5">Capacity</th>
                  <th className="px-5 py-3.5">Booked / Held</th>
                  <th className="px-5 py-3.5">Available</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {concerts.map((c) => (
                  <tr key={c.id} className="hover:bg-zinc-800/30">
                    <td className="px-5 py-4">
                      <div className="font-semibold text-white">{c.name}</div>
                      <div className="text-xs text-zinc-400">
                        {c.artist} • {formatCurrency(c.ticketPriceCents)}
                      </div>
                    </td>
                    <td className="px-5 py-4 text-xs text-zinc-300">
                      <div>{formatEventDate(c.startsAt)}</div>
                      <div className="text-zinc-400">
                        {c.venue}, {c.location}
                      </div>
                    </td>
                    <td className="px-5 py-4 font-semibold text-white">{c.totalCapacity}</td>
                    <td className="px-5 py-4 text-zinc-300">
                      {c.confirmedBookedCount} booked / {c.activeHeldCount} held
                    </td>
                    <td className="px-5 py-4 font-semibold text-emerald-400">
                      {c.availableCount}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          to={`/concerts/${c.id}/seats`}
                          className="rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                        >
                          Seat Map
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleReconcile(c.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/10"
                          title="Verify database inventory reconciliation"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Reconcile
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setModal({
                              mode: 'edit',
                              id: c.id,
                              name: c.name,
                              artist: c.artist,
                              category: c.category,
                              venue: c.venue,
                              location: c.location,
                              posterUrl: c.posterUrl,
                              description: c.description,
                              startsAt: new Date(c.startsAt).toISOString().slice(0, 16),
                              ticketPriceRupees: Math.round(c.ticketPriceCents / 100),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                        >
                          <Edit3 className="h-3.5 w-3.5" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10"
                          title="Delete concert (only when no active holds or bookings exist)"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-900 p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">
                {modal.mode === 'create' ? 'Create Concert' : 'Edit Concert'}
              </h2>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="text-sm text-zinc-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3.5">
              <input
                type="text"
                required
                placeholder="Concert Name *"
                value={modal.name}
                onChange={(e) => setModal({ ...modal, name: e.target.value })}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Artist *"
                  value={modal.artist}
                  onChange={(e) => setModal({ ...modal, artist: e.target.value })}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="Category *"
                  value={modal.category}
                  onChange={(e) => setModal({ ...modal, category: e.target.value })}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Venue *"
                  value={modal.venue}
                  onChange={(e) => setModal({ ...modal, venue: e.target.value })}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  required
                  placeholder="City *"
                  value={modal.location}
                  onChange={(e) => setModal({ ...modal, location: e.target.value })}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-zinc-400">
                  Date &amp; Time *
                  <input
                    type="datetime-local"
                    required
                    value={modal.startsAt}
                    onChange={(e) => setModal({ ...modal, startsAt: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </label>
                <label className="block text-xs text-zinc-400">
                  Base Price (INR) *
                  <input
                    type="number"
                    min="0"
                    required
                    value={modal.ticketPriceRupees}
                    onChange={(e) => setModal({ ...modal, ticketPriceRupees: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                  />
                </label>
              </div>
              {modal.mode === 'create' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs text-zinc-400">
                    Total Seats (1..500) *
                    <input
                      type="number"
                      min="1"
                      max="500"
                      required
                      value={modal.totalCapacity}
                      onChange={(e) => setModal({ ...modal, totalCapacity: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                    />
                  </label>
                  <label className="block text-xs text-zinc-400">
                    Seats Per Row
                    <input
                      type="number"
                      min="2"
                      max="20"
                      required
                      value={modal.seatsPerRow}
                      onChange={(e) => setModal({ ...modal, seatsPerRow: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white"
                    />
                  </label>
                </div>
              )}
              <input
                type="url"
                placeholder="Poster Image URL (optional)"
                value={modal.posterUrl}
                onChange={(e) => setModal({ ...modal, posterUrl: e.target.value })}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
              <textarea
                rows="3"
                placeholder="Description"
                value={modal.description}
                onChange={(e) => setModal({ ...modal, description: e.target.value })}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2 text-sm text-white"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModal(null)}
                  className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500"
                >
                  {modal.mode === 'create' ? 'Publish Concert' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
