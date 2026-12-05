import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { apiFetch, clearAuthToken } from './api.js';
import Navbar from './components/Navbar.jsx';
import { LoadingScreen, ToastContainer } from './components/StatusUI.jsx';
import HomePage from './pages/HomePage.jsx';
import ConcertsPage from './pages/ConcertsPage.jsx';
import ConcertDetailPage from './pages/ConcertDetailPage.jsx';
import SeatSelectionPage from './pages/SeatSelectionPage.jsx';
import HoldCheckoutPage from './pages/HoldCheckoutPage.jsx';
import BookingConfirmationPage from './pages/BookingConfirmationPage.jsx';
import MyBookingsPage from './pages/MyBookingsPage.jsx';
import AuthPage from './pages/AuthPage.jsx';
import OrganizerDashboardPage from './pages/OrganizerDashboardPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

const USE_HASH_ROUTER = import.meta.env.VITE_HASH_ROUTER === 'true';

function ProtectedRoute({ user, booting, children }) {
  if (booting) return <LoadingScreen label="Checking ConcertBooking session..." />;
  if (!user) return <Navigate to="/auth?mode=login" replace />;
  return children;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    apiFetch('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setBooting(false));
  }, []);

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearAuthToken();
    setUser(null);
    pushToast('Signed out.', 'info');
  }

  const Router = USE_HASH_ROUTER ? HashRouter : BrowserRouter;
  const routerProps = USE_HASH_ROUTER ? {} : { basename: import.meta.env.BASE_URL };

  return (
    <Router {...routerProps}>
      <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
        <Navbar user={user} onLogout={handleLogout} />
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-8 sm:px-6">
          <Routes>
            <Route path="/" element={<HomePage user={user} />} />
            <Route path="/concerts" element={<ConcertsPage />} />
            <Route path="/concerts/:id" element={<ConcertDetailPage />} />
            <Route
              path="/concerts/:id/seats"
              element={<SeatSelectionPage user={user} pushToast={pushToast} />}
            />
            <Route
              path="/holds/:id"
              element={
                <ProtectedRoute user={user} booting={booting}>
                  <HoldCheckoutPage pushToast={pushToast} />
                </ProtectedRoute>
              }
            />
            <Route
              path="/bookings/:id"
              element={
                <ProtectedRoute user={user} booting={booting}>
                  <BookingConfirmationPage pushToast={pushToast} />
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-bookings"
              element={
                <ProtectedRoute user={user} booting={booting}>
                  <MyBookingsPage pushToast={pushToast} />
                </ProtectedRoute>
              }
            />
            <Route
              path="/organizer"
              element={
                <ProtectedRoute user={user} booting={booting}>
                  <OrganizerDashboardPage user={user} pushToast={pushToast} />
                </ProtectedRoute>
              }
            />
            <Route
              path="/auth"
              element={<AuthPage onAuthSuccess={setUser} pushToast={pushToast} />}
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>
        <footer className="border-t border-zinc-800/80 bg-zinc-950 py-6 text-center text-xs text-zinc-500">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 flex flex-col items-center justify-between gap-2 sm:flex-row">
            <span className="font-semibold text-zinc-300">
              ConcertBooking — Book Your Seat. Experience the Moment.
            </span>
            <span>Numbered seat locking backed by PostgreSQL transactions.</span>
          </div>
        </footer>
        <ToastContainer toasts={toasts} />
      </div>
    </Router>
  );
}
