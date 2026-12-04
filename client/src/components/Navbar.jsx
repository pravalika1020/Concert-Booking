import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Calendar, LogOut, Menu, Search, Ticket, User, X, LayoutDashboard } from 'lucide-react';

export default function Navbar({ user, onLogout }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  function handleSearch(e) {
    e.preventDefault();
    const q = query.trim();
    navigate(q ? `/concerts?q=${encodeURIComponent(q)}` : '/concerts');
    setMenuOpen(false);
  }

  const navClass = ({ isActive }) =>
    `px-3 py-2 rounded-lg text-sm font-medium transition ${
      isActive
        ? 'bg-zinc-800 text-white'
        : 'text-zinc-300 hover:text-white hover:bg-zinc-900'
    }`;

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-rose-600 font-bold text-white shadow-sm">
              <Ticket className="h-5 w-5" />
            </div>
            <div>
              <span className="block text-base font-bold tracking-tight text-white">
                ConcertBooking
              </span>
              <span className="block text-[11px] text-zinc-400">
                Book Your Seat. Experience the Moment.
              </span>
            </div>
          </Link>

          <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
            <NavLink to="/" end className={navClass}>
              Home
            </NavLink>
            <NavLink to="/concerts" className={navClass}>
              Concerts
            </NavLink>
            {user && (
              <NavLink to="/my-bookings" className={navClass}>
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-4 w-4" /> My Bookings
                </span>
              </NavLink>
            )}
            {user?.role === 'organizer' && (
              <NavLink to="/organizer" className={navClass}>
                <span className="inline-flex items-center gap-1.5">
                  <LayoutDashboard className="h-4 w-4" /> Organiser
                </span>
              </NavLink>
            )}
          </nav>
        </div>

        <form onSubmit={handleSearch} className="hidden flex-1 max-w-xs lg:flex">
          <div className="relative w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search concerts, artists, cities..."
              aria-label="Search concerts"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-9 pr-3 text-sm text-white placeholder-zinc-500 focus:border-rose-500 focus:outline-none"
            />
          </div>
        </form>

        <div className="hidden items-center gap-3 md:flex">
          {user ? (
            <>
              <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5">
                <User className="h-4 w-4 text-rose-400" />
                <div className="text-left">
                  <div className="text-xs font-semibold text-white">
                    {user.name}{' '}
                    <span className="ml-1 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-300">
                      {user.role}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-sm font-medium text-zinc-300 hover:bg-zinc-900 hover:text-white"
              >
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/auth?mode=login"
                className="rounded-lg border border-zinc-800 px-3.5 py-1.5 text-sm font-medium text-zinc-200 hover:bg-zinc-900"
              >
                Log in
              </Link>
              <Link
                to="/auth?mode=register"
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-rose-500"
              >
                Register
              </Link>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="rounded-lg border border-zinc-800 p-2 text-zinc-300 md:hidden"
          aria-label="Toggle navigation menu"
        >
          {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {menuOpen && (
        <div className="border-t border-zinc-800 bg-zinc-950 px-4 py-4 space-y-3 md:hidden">
          <form onSubmit={handleSearch}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search concerts, artists, cities..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-2 pl-9 pr-3 text-sm text-white"
              />
            </div>
          </form>
          <div className="flex flex-col gap-1">
            <NavLink to="/" end className={navClass} onClick={() => setMenuOpen(false)}>
              Home
            </NavLink>
            <NavLink to="/concerts" className={navClass} onClick={() => setMenuOpen(false)}>
              Concerts
            </NavLink>
            {user && (
              <NavLink to="/my-bookings" className={navClass} onClick={() => setMenuOpen(false)}>
                My Bookings
              </NavLink>
            )}
            {user?.role === 'organizer' && (
              <NavLink to="/organizer" className={navClass} onClick={() => setMenuOpen(false)}>
                Organiser Dashboard
              </NavLink>
            )}
          </div>
          {user ? (
            <div className="flex items-center justify-between border-t border-zinc-800 pt-3">
              <span className="text-sm text-zinc-300">
                {user.name} ({user.role})
              </span>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
                className="rounded-lg border border-zinc-800 px-3 py-1.5 text-sm text-zinc-200"
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 border-t border-zinc-800 pt-3">
              <Link
                to="/auth?mode=login"
                onClick={() => setMenuOpen(false)}
                className="rounded-lg border border-zinc-800 py-2 text-center text-sm font-medium text-zinc-200"
              >
                Log in
              </Link>
              <Link
                to="/auth?mode=register"
                onClick={() => setMenuOpen(false)}
                className="rounded-lg bg-rose-600 py-2 text-center text-sm font-semibold text-white"
              >
                Register
              </Link>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
