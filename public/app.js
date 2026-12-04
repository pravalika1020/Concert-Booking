const state = {
  user: null,
  view: 'events',
  events: [],
  holds: [],
  bookings: [],
  clockOffsetMs: 0,
  idempotencyKeys: loadIdempotencyKeys(),
  pollTimer: null,
  tickTimer: null,
};

function loadIdempotencyKeys() {
  try {
    return JSON.parse(localStorage.getItem('stagepass_idempotency_keys') || '{}');
  } catch {
    return {};
  }
}

function getOrCreateConfirmKey(holdId) {
  if (!state.idempotencyKeys[holdId]) {
    state.idempotencyKeys[holdId] =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `confirm-${holdId}-${crypto.randomUUID()}`
        : `confirm-${holdId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      localStorage.setItem('stagepass_idempotency_keys', JSON.stringify(state.idempotencyKeys));
    } catch {
      // Ignore storage quota errors
    }
  }
  return state.idempotencyKeys[holdId];
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatRemainingMs(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function serverNow() {
  return Date.now() + state.clockOffsetMs;
}

function updateClockOffset(serverTime) {
  if (typeof serverTime === 'number') {
    state.clockOffsetMs = serverTime - Date.now();
  }
}

async function bootstrap() {
  bindUIEvents();
  try {
    const { user } = await api('/api/auth/me');
    setAuthenticatedUser(user);
    await refreshAll();
  } catch {
    setAuthenticatedUser(null);
  }
}

function setAuthenticatedUser(user) {
  state.user = user;
  const authView = document.getElementById('auth-view');
  const eventsView = document.getElementById('events-view');
  const bookingsView = document.getElementById('bookings-view');
  const nav = document.getElementById('main-nav');
  const userMenu = document.getElementById('user-menu');

  if (!user) {
    authView.classList.remove('hidden');
    eventsView.classList.add('hidden');
    bookingsView.classList.add('hidden');
    nav.classList.add('hidden');
    userMenu.classList.add('hidden');
    stopTimers();
    return;
  }

  authView.classList.add('hidden');
  nav.classList.remove('hidden');
  userMenu.classList.remove('hidden');
  document.getElementById('user-name-display').textContent = user.name;
  document.getElementById('user-email-display').textContent = user.email;
  switchView(state.view);
  startTimers();
}

function switchView(view) {
  state.view = view;
  const eventsView = document.getElementById('events-view');
  const bookingsView = document.getElementById('bookings-view');

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });

  if (view === 'bookings') {
    eventsView.classList.add('hidden');
    bookingsView.classList.remove('hidden');
  } else {
    bookingsView.classList.add('hidden');
    eventsView.classList.remove('hidden');
  }
}

function startTimers() {
  stopTimers();
  state.pollTimer = setInterval(() => {
    if (state.user) refreshAll({ silent: true });
  }, 2000);

  state.tickTimer = setInterval(() => {
    updateCountdowns();
  }, 500);
}

function stopTimers() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  if (state.tickTimer) clearInterval(state.tickTimer);
  state.pollTimer = null;
  state.tickTimer = null;
}

async function refreshAll({ silent = false } = {}) {
  if (!state.user) return;
  try {
    const [eventsRes, bookingsRes] = await Promise.all([
      api('/api/events'),
      api('/api/me/bookings'),
    ]);
    updateClockOffset(eventsRes.serverTime ?? bookingsRes.serverTime);
    state.events = eventsRes.events;
    state.holds = bookingsRes.holds;
    state.bookings = bookingsRes.bookings;
    renderEvents();
    renderBookings();
    document.getElementById('last-sync-label').textContent =
      `Synced ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    if (err.status === 401) {
      setAuthenticatedUser(null);
      return;
    }
    if (!silent) showToast(err.message, 'error');
  }
}

function renderEvents() {
  const grid = document.getElementById('events-grid');
  if (state.events.length === 0) {
    grid.innerHTML = `<div class="empty-box">No events yet. Click <strong>+ Create Event</strong> to add the first concert.</div>`;
    return;
  }

  // Preserve current inputs per event card before re-render
  const draftQty = {};
  const draftTtl = {};
  grid.querySelectorAll('form[data-event-id]').forEach((form) => {
    const id = form.dataset.eventId;
    draftQty[id] = form.elements.quantity?.value;
    draftTtl[id] = form.elements.ttlSeconds?.value;
  });

  grid.innerHTML = state.events
    .map((ev) => {
      const confirmedPct = (ev.confirmedBookings / ev.capacity) * 100;
      const heldPct = (ev.activeHolds / ev.capacity) * 100;
      const pillClass =
        ev.available === 0 ? 'soldout' : ev.available <= Math.max(3, ev.capacity * 0.15) ? 'low' : '';
      const qVal = draftQty[ev.id] || '1';
      const ttlVal = draftTtl[ev.id] || '120';

      return `
        <article class="card event-card">
          <div class="event-top">
            <div>
              <h3 class="event-title">${escapeHtml(ev.name)}</h3>
              <div class="event-meta">
                ${escapeHtml(ev.venue || 'Venue TBA')}${ev.startsAt ? ` · ${escapeHtml(ev.startsAt)}` : ''}
              </div>
            </div>
            <span class="seats-pill ${pillClass}">
              ${ev.available === 0 ? 'Sold out' : `${ev.available} left`}
            </span>
          </div>

          ${ev.description ? `<p class="event-desc">${escapeHtml(ev.description)}</p>` : ''}

          <div class="capacity-bar" title="Confirmed: ${ev.confirmedBookings}, Active Holds: ${ev.activeHolds}, Available: ${ev.available}">
            <div class="bar-confirmed" style="width:${confirmedPct}%"></div>
            <div class="bar-held" style="width:${heldPct}%"></div>
          </div>

          <div class="stats-row">
            <div><span class="stat-val">${ev.available}</span><span class="stat-lbl">Available</span></div>
            <div><span class="stat-val">${ev.activeHolds}</span><span class="stat-lbl">Held</span></div>
            <div><span class="stat-val">${ev.confirmedBookings}</span><span class="stat-lbl">Confirmed</span></div>
            <div><span class="stat-val">${ev.capacity}</span><span class="stat-lbl">Capacity</span></div>
          </div>

          <div class="reconcile-tag">
            <span>By ${escapeHtml(ev.organizerName)}</span>
            <span class="${ev.reconciled ? 'reconcile-ok' : ''}">
              ${ev.reconciled ? '✓ Books reconciled' : 'Check mismatch'}
            </span>
          </div>

          <form class="hold-form" data-event-id="${escapeHtml(ev.id)}">
            <input
              type="number"
              name="quantity"
              min="1"
              max="${Math.max(1, ev.available)}"
              value="${escapeHtml(qVal)}"
              aria-label="Seats"
              ${ev.available === 0 ? 'disabled' : ''}
              required
            />
            <select name="ttlSeconds" aria-label="Hold duration" ${ev.available === 0 ? 'disabled' : ''}>
              <option value="120" ${ttlVal === '120' ? 'selected' : ''}>Hold: 2 min (default)</option>
              <option value="60" ${ttlVal === '60' ? 'selected' : ''}>Hold: 60 sec</option>
              <option value="30" ${ttlVal === '30' ? 'selected' : ''}>Hold: 30 sec</option>
              <option value="15" ${ttlVal === '15' ? 'selected' : ''}>Hold: 15 sec</option>
              <option value="300" ${ttlVal === '300' ? 'selected' : ''}>Hold: 5 min</option>
            </select>
            <button type="submit" class="btn btn-primary" ${ev.available === 0 ? 'disabled' : ''}>
              Hold Seats
            </button>
          </form>
        </article>
      `;
    })
    .join('');
}

function renderBookings() {
  const now = serverNow();
  const activeHolds = state.holds.filter((h) => h.status === 'active' && h.expiresAt > now);
  const confirmedBookings = state.bookings.filter((b) => b.status === 'confirmed');
  const historyItems = [
    ...state.holds
      .filter((h) => h.status === 'expired' || h.status === 'cancelled' || (h.status === 'active' && h.expiresAt <= now))
      .map((h) => ({
        kind: 'Hold',
        id: h.id,
        eventName: h.eventName,
        venue: h.venue,
        quantity: h.quantity,
        status: h.status === 'active' ? 'expired' : h.status,
        updatedAt: h.updatedAt,
      })),
    ...state.bookings
      .filter((b) => b.status === 'cancelled')
      .map((b) => ({
        kind: 'Booking',
        id: b.id,
        eventName: b.eventName,
        venue: b.venue,
        quantity: b.quantity,
        status: b.status,
        updatedAt: b.updatedAt,
      })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);

  const badge = document.getElementById('active-hold-badge');
  badge.textContent = String(activeHolds.length);
  badge.classList.toggle('hidden', activeHolds.length === 0);

  const holdsEl = document.getElementById('active-holds-list');
  holdsEl.innerHTML =
    activeHolds.length === 0
      ? `<div class="empty-box">No active holds. Reserve seats from the Events tab.</div>`
      : activeHolds
          .map(
            (h) => `
          <div class="card item-card">
            <div class="item-main">
              <div class="item-title">${escapeHtml(h.eventName)} — ${h.quantity} seat${h.quantity > 1 ? 's' : ''}</div>
              <div class="item-sub">
                Hold ID: <code>${escapeHtml(h.id.slice(0, 8))}</code> · ${escapeHtml(h.venue || 'Venue TBA')}
              </div>
            </div>
            <div class="item-actions">
              <span class="countdown" data-expires-at="${h.expiresAt}">
                ${formatRemainingMs(h.expiresAt - now)}
              </span>
              <button type="button" class="btn btn-success btn-sm" data-confirm-hold="${escapeHtml(h.id)}">
                Confirm Booking
              </button>
              <button type="button" class="btn btn-danger btn-sm" data-cancel-hold="${escapeHtml(h.id)}">
                Cancel Hold
              </button>
            </div>
          </div>
        `
          )
          .join('');

  const bookingsEl = document.getElementById('confirmed-bookings-list');
  bookingsEl.innerHTML =
    confirmedBookings.length === 0
      ? `<div class="empty-box">No confirmed bookings yet.</div>`
      : confirmedBookings
          .map(
            (b) => `
          <div class="card item-card">
            <div class="item-main">
              <div class="item-title">${escapeHtml(b.eventName)} — ${b.quantity} seat${b.quantity > 1 ? 's' : ''}</div>
              <div class="item-sub">
                Booking ID: <code>${escapeHtml(b.id.slice(0, 8))}</code> · ${escapeHtml(b.venue || 'Venue TBA')}${b.startsAt ? ` · ${escapeHtml(b.startsAt)}` : ''}
              </div>
            </div>
            <div class="item-actions">
              <span class="status-chip status-confirmed">Confirmed</span>
              <button type="button" class="btn btn-danger btn-sm" data-cancel-booking="${escapeHtml(b.id)}">
                Cancel Booking
              </button>
            </div>
          </div>
        `
          )
          .join('');

  const historyEl = document.getElementById('history-list');
  historyEl.innerHTML =
    historyItems.length === 0
      ? `<div class="empty-box">No expired or cancelled items.</div>`
      : historyItems
          .map(
            (item) => `
          <div class="card item-card">
            <div class="item-main">
              <div class="item-title">${escapeHtml(item.eventName)} — ${item.quantity} seat${item.quantity > 1 ? 's' : ''}</div>
              <div class="item-sub">${item.kind} <code>${escapeHtml(item.id.slice(0, 8))}</code> · ${new Date(item.updatedAt).toLocaleString()}</div>
            </div>
            <div class="item-actions">
              <span class="status-chip status-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
            </div>
          </div>
        `
          )
          .join('');
}

function updateCountdowns() {
  const now = serverNow();
  let expiredTriggered = false;
  document.querySelectorAll('.countdown[data-expires-at]').forEach((el) => {
    const expiresAt = Number(el.dataset.expiresAt);
    const rem = expiresAt - now;
    el.textContent = formatRemainingMs(rem);
    if (rem <= 0) {
      expiredTriggered = true;
    }
  });
  if (expiredTriggered) {
    refreshAll({ silent: true });
  }
}

function bindUIEvents() {
  // Auth tabs
  document.querySelectorAll('[data-auth-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.authTab;
      document.querySelectorAll('[data-auth-tab]').forEach((t) =>
        t.classList.toggle('active', t === tab)
      );
      document.getElementById('login-form').classList.toggle('hidden', target !== 'login');
      document.getElementById('signup-form').classList.toggle('hidden', target !== 'signup');
    });
  });

  document.getElementById('fill-demo-btn').addEventListener('click', () => {
    const form = document.getElementById('login-form');
    form.elements.email.value = 'organizer@stagepass.live';
    form.elements.password.value = 'password123';
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const { user } = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: form.elements.email.value,
          password: form.elements.password.value,
        }),
      });
      setAuthenticatedUser(user);
      await refreshAll();
      showToast(`Welcome back, ${user.name}!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const { user } = await api('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          name: form.elements.name.value,
          email: form.elements.email.value,
          password: form.elements.password.value,
        }),
      });
      setAuthenticatedUser(user);
      await refreshAll();
      showToast(`Account created for ${user.name}!`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthenticatedUser(null);
    showToast('Signed out.');
  });

  // Navigation
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.dataset.view);
      refreshAll({ silent: true });
    });
  });

  document.getElementById('back-to-events-btn').addEventListener('click', () => {
    switchView('events');
  });

  // Create Event modal
  const modal = document.getElementById('create-event-modal');
  const openModal = () => modal.classList.remove('hidden');
  const closeModal = () => modal.classList.add('hidden');

  document.getElementById('open-create-event-btn').addEventListener('click', openModal);
  document.getElementById('close-create-event-btn').addEventListener('click', closeModal);
  document.getElementById('cancel-create-event-btn').addEventListener('click', closeModal);

  document.getElementById('create-event-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const { event } = await api('/api/events', {
        method: 'POST',
        body: JSON.stringify({
          name: form.elements.name.value,
          capacity: Number(form.elements.capacity.value),
          startsAt: form.elements.startsAt.value,
          venue: form.elements.venue.value,
          description: form.elements.description.value,
        }),
      });
      form.reset();
      form.elements.capacity.value = '25';
      closeModal();
      switchView('events');
      await refreshAll();
      showToast(`Created "${event.name}" with ${event.capacity} seats.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Hold Seats submission (event delegation)
  document.getElementById('events-grid').addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-event-id]');
    if (!form) return;
    e.preventDefault();
    const eventId = form.dataset.eventId;
    const quantity = Number(form.elements.quantity.value);
    const ttlSeconds = Number(form.elements.ttlSeconds.value);
    try {
      const { hold } = await api(`/api/events/${encodeURIComponent(eventId)}/holds`, {
        method: 'POST',
        body: JSON.stringify({ quantity, ttlSeconds }),
      });
      showToast(
        `Held ${hold.quantity} seat${hold.quantity > 1 ? 's' : ''} for ${ttlSeconds}s! Confirm in My Bookings.`,
        'success'
      );
      switchView('bookings');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
      await refreshAll({ silent: true });
    }
  });

  // Bookings actions (event delegation)
  document.getElementById('bookings-view').addEventListener('click', async (e) => {
    const confirmBtn = e.target.closest('[data-confirm-hold]');
    if (confirmBtn) {
      const holdId = confirmBtn.dataset.confirmHold;
      const key = getOrCreateConfirmKey(holdId);
      confirmBtn.disabled = true;
      try {
        const { booking } = await api(`/api/holds/${encodeURIComponent(holdId)}/confirm`, {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body: JSON.stringify({}),
        });
        showToast(`Booking confirmed (${booking.quantity} seat${booking.quantity > 1 ? 's' : ''})!`, 'success');
        await refreshAll();
      } catch (err) {
        showToast(err.message, 'error');
        await refreshAll({ silent: true });
      } finally {
        confirmBtn.disabled = false;
      }
      return;
    }

    const cancelHoldBtn = e.target.closest('[data-cancel-hold]');
    if (cancelHoldBtn) {
      const holdId = cancelHoldBtn.dataset.cancelHold;
      cancelHoldBtn.disabled = true;
      try {
        await api(`/api/holds/${encodeURIComponent(holdId)}/cancel`, { method: 'POST' });
        showToast('Hold cancelled and seats returned to inventory.');
        await refreshAll();
      } catch (err) {
        showToast(err.message, 'error');
        await refreshAll({ silent: true });
      } finally {
        cancelHoldBtn.disabled = false;
      }
      return;
    }

    const cancelBookingBtn = e.target.closest('[data-cancel-booking]');
    if (cancelBookingBtn) {
      const bookingId = cancelBookingBtn.dataset.cancelBooking;
      cancelBookingBtn.disabled = true;
      try {
        await api(`/api/bookings/${encodeURIComponent(bookingId)}/cancel`, { method: 'POST' });
        showToast('Booking cancelled and seats returned to inventory.');
        await refreshAll();
      } catch (err) {
        showToast(err.message, 'error');
        await refreshAll({ silent: true });
      } finally {
        cancelBookingBtn.disabled = false;
      }
    }
  });
}

bootstrap();
