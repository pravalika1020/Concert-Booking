import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { openDatabase } from '../src/db.js';
import { placeHold } from '../src/bookingService.js';

async function startTestServer({ sweeperIntervalMs = 0 } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'concert-booking-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const app = createApp({ dbPath, seedDemo: false, sweeperIntervalMs });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    dbPath,
    app,
    async cleanup() {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function apiReq(baseUrl, route, { method = 'GET', token, body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, data };
}

async function signup(baseUrl, email, name = 'Test User', password = 'password123') {
  const res = await apiReq(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email, name, password },
  });
  assert.equal(res.status, 201);
  return { user: res.data.user, token: res.data.token };
}

test('Auth gate and event creation/browse', async () => {
  const srv = await startTestServer();
  try {
    const unauth = await apiReq(srv.baseUrl, '/api/events');
    assert.equal(unauth.status, 401);

    const alice = await signup(srv.baseUrl, 'alice@example.com', 'Alice');
    const created = await apiReq(srv.baseUrl, '/api/events', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Indie Night', capacity: 25, venue: 'Club 9' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.event.capacity, 25);
    assert.equal(created.data.event.available, 25);

    const list = await apiReq(srv.baseUrl, '/api/events', { token: alice.token });
    assert.equal(list.status, 200);
    assert.equal(list.data.events.length, 1);
    assert.equal(list.data.events[0].name, 'Indie Night');
  } finally {
    await srv.cleanup();
  }
});

test('G1: No oversell under concurrent HTTP rush and multi-connection DB contention', async () => {
  const srv = await startTestServer();
  try {
    const org = await signup(srv.baseUrl, 'org@example.com', 'Organizer');
    const eventRes = await apiReq(srv.baseUrl, '/api/events', {
      method: 'POST',
      token: org.token,
      body: { name: 'Sold Out Rush', capacity: 10 },
    });
    const eventId = eventRes.data.event.id;

    // 40 users simultaneously try to hold 1 seat each on a 10-seat event
    const users = await Promise.all(
      Array.from({ length: 40 }, (_, i) => signup(srv.baseUrl, `rush${i}@example.com`, `Rush ${i}`))
    );

    const holdResponses = await Promise.all(
      users.map((u) =>
        apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
          method: 'POST',
          token: u.token,
          body: { quantity: 1, ttlSeconds: 120 },
        })
      )
    );

    const successes = holdResponses.filter((r) => r.status === 201);
    const conflicts = holdResponses.filter((r) => r.status === 409);
    assert.equal(successes.length, 10, 'Exactly 10 holds must succeed for capacity 10');
    assert.equal(conflicts.length, 30, 'Remaining 30 requests must be rejected');

    const rec = await apiReq(srv.baseUrl, `/api/events/${eventId}/reconcile`, { token: org.token });
    assert.equal(rec.status, 200);
    assert.equal(rec.data.activeHolds, 10);
    assert.equal(rec.data.confirmedBookings, 0);
    assert.equal(rec.data.remainingSeats, 0);
    assert.equal(rec.data.reconciled, true);

    // Two users racing for the last seat of a 1-seat event
    const lastSeatEvent = await apiReq(srv.baseUrl, '/api/events', {
      method: 'POST',
      token: org.token,
      body: { name: 'One Seat Left', capacity: 1 },
    });
    const lastId = lastSeatEvent.data.event.id;
    const [r1, r2] = await Promise.all([
      apiReq(srv.baseUrl, `/api/events/${lastId}/holds`, {
        method: 'POST',
        token: users[0].token,
        body: { quantity: 1 },
      }),
      apiReq(srv.baseUrl, `/api/events/${lastId}/holds`, {
        method: 'POST',
        token: users[1].token,
        body: { quantity: 1 },
      }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);

    // Verify SQLite CHECK constraint rejects invalid negative remaining_seats directly at DB layer
    assert.throws(() => {
      srv.app.db
        .prepare('UPDATE events SET remaining_seats = remaining_seats - 1 WHERE id = ?')
        .run(lastId);
    });

    // Multi-connection contention test on the same SQLite DB file
    const secondConn = openDatabase(srv.dbPath);
    try {
      const twoSeatEvent = await apiReq(srv.baseUrl, '/api/events', {
        method: 'POST',
        token: org.token,
        body: { name: 'Multi Conn', capacity: 2 },
      });
      const mcId = twoSeatEvent.data.event.id;
      const h1 = placeHold(srv.app.db, users[0].user.id, { eventId: mcId, quantity: 2 });
      assert.equal(h1.hold.quantity, 2);
      assert.throws(() => {
        placeHold(secondConn, users[1].user.id, { eventId: mcId, quantity: 1 });
      }, /Not enough seats/);
    } finally {
      secondConn.close();
    }
  } finally {
    await srv.cleanup();
  }
});

test('G2: Holds release themselves on TTL expiry (lazy expiry and background sweeper)', async () => {
  const srv = await startTestServer({ sweeperIntervalMs: 100 });
  try {
    const alice = await signup(srv.baseUrl, 'alice@example.com', 'Alice');
    const bob = await signup(srv.baseUrl, 'bob@example.com', 'Bob');
    const ev = await apiReq(srv.baseUrl, '/api/events', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Expiry Concert', capacity: 3 },
    });
    const eventId = ev.data.event.id;

    const holdRes = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: alice.token,
      body: { quantity: 3, ttlSeconds: 1 },
    });
    assert.equal(holdRes.status, 201);
    const holdId = holdRes.data.hold.id;

    // Immediately sold out for Bob
    const bobFail = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: bob.token,
      body: { quantity: 1 },
    });
    assert.equal(bobFail.status, 409);

    // Wait past 1s TTL
    await new Promise((r) => setTimeout(r, 1250));

    // Expired hold cannot be confirmed
    const lateConfirm = await apiReq(srv.baseUrl, `/api/holds/${holdId}/confirm`, {
      method: 'POST',
      token: alice.token,
      headers: { 'Idempotency-Key': 'late-key' },
    });
    assert.equal(lateConfirm.status, 409);

    // Seats are available again for Bob
    const bobOk = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: bob.token,
      body: { quantity: 3, ttlSeconds: 60 },
    });
    assert.equal(bobOk.status, 201);

    const rec = await apiReq(srv.baseUrl, `/api/events/${eventId}/reconcile`, { token: alice.token });
    assert.equal(rec.data.reconciled, true);
    assert.equal(rec.data.activeHolds, 3);
    assert.equal(rec.data.remainingSeats, 0);
  } finally {
    await srv.cleanup();
  }
});

test('G3: Confirm is idempotent under sequential and concurrent retries', async () => {
  const srv = await startTestServer();
  try {
    const alice = await signup(srv.baseUrl, 'alice@example.com', 'Alice');
    const ev = await apiReq(srv.baseUrl, '/api/events', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Idempotent Gig', capacity: 10 },
    });
    const eventId = ev.data.event.id;

    const holdRes = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: alice.token,
      body: { quantity: 2, ttlSeconds: 120 },
    });
    const holdId = holdRes.data.hold.id;

    // Fire 10 concurrent confirms with the exact same Idempotency-Key
    const key = 'confirm-key-abc-123';
    const replies = await Promise.all(
      Array.from({ length: 10 }, () =>
        apiReq(srv.baseUrl, `/api/holds/${holdId}/confirm`, {
          method: 'POST',
          token: alice.token,
          headers: { 'Idempotency-Key': key },
        })
      )
    );

    for (const r of replies) {
      assert.equal(r.status, 201);
      assert.equal(r.data.booking.id, replies[0].data.booking.id);
    }

    // Sequential retry returns exact same booking
    const retry = await apiReq(srv.baseUrl, `/api/holds/${holdId}/confirm`, {
      method: 'POST',
      token: alice.token,
      headers: { 'Idempotency-Key': key },
    });
    assert.equal(retry.status, 201);
    assert.equal(retry.data.booking.id, replies[0].data.booking.id);
    assert.equal(retry.headers.get('idempotent-replayed'), 'true');

    // Different idempotency key on the already-confirmed hold is refused
    const diffKey = await apiReq(srv.baseUrl, `/api/holds/${holdId}/confirm`, {
      method: 'POST',
      token: alice.token,
      headers: { 'Idempotency-Key': 'different-key' },
    });
    assert.equal(diffKey.status, 409);

    // Only 1 booking row exists in DB
    const countRow = srv.app.db
      .prepare('SELECT COUNT(*) AS cnt FROM bookings WHERE hold_id = ?')
      .get(holdId);
    assert.equal(countRow.cnt, 1);

    // Using the same key on a DIFFERENT hold is refused
    const hold2 = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: alice.token,
      body: { quantity: 1 },
    });
    const reuseKeyOtherHold = await apiReq(
      srv.baseUrl,
      `/api/holds/${hold2.data.hold.id}/confirm`,
      {
        method: 'POST',
        token: alice.token,
        headers: { 'Idempotency-Key': key },
      }
    );
    assert.equal(reuseKeyOtherHold.status, 409);
  } finally {
    await srv.cleanup();
  }
});

test('G4: Owners only — server refuses cross-user confirm/cancel and isolates My Bookings', async () => {
  const srv = await startTestServer();
  try {
    const alice = await signup(srv.baseUrl, 'alice@example.com', 'Alice');
    const mallory = await signup(srv.baseUrl, 'mallory@example.com', 'Mallory');

    const ev = await apiReq(srv.baseUrl, '/api/events', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Private Show', capacity: 5 },
    });
    const eventId = ev.data.event.id;

    const holdRes = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: alice.token,
      body: { quantity: 2 },
    });
    const holdId = holdRes.data.hold.id;

    // Mallory cannot confirm or cancel Alice's hold
    const mConfirm = await apiReq(srv.baseUrl, `/api/holds/${holdId}/confirm`, {
      method: 'POST',
      token: mallory.token,
      headers: { 'Idempotency-Key': 'mallory-steal' },
    });
    assert.equal(mConfirm.status, 403);

    const mCancelHold = await apiReq(srv.baseUrl, `/api/holds/${holdId}/cancel`, {
      method: 'POST',
      token: mallory.token,
    });
    assert.equal(mCancelHold.status, 403);

    // Mallory cannot see Alice's hold in /api/me/bookings
    const mList = await apiReq(srv.baseUrl, '/api/me/bookings', { token: mallory.token });
    assert.equal(mList.data.holds.length, 0);
    assert.equal(mList.data.bookings.length, 0);

    // Alice confirms her hold
    const aConfirm = await apiReq(srv.baseUrl, `/api/holds/${holdId}/confirm`, {
      method: 'POST',
      token: alice.token,
      headers: { 'Idempotency-Key': 'alice-confirm' },
    });
    assert.equal(aConfirm.status, 201);
    const bookingId = aConfirm.data.booking.id;

    // Mallory cannot cancel Alice's booking
    const mCancelBooking = await apiReq(srv.baseUrl, `/api/bookings/${bookingId}/cancel`, {
      method: 'POST',
      token: mallory.token,
    });
    assert.equal(mCancelBooking.status, 403);
  } finally {
    await srv.cleanup();
  }
});

test('G5: Books reconcile across holds, confirms, hold cancellations, booking cancellations, and expiries', async () => {
  const srv = await startTestServer();
  try {
    const alice = await signup(srv.baseUrl, 'alice@example.com', 'Alice');
    const bob = await signup(srv.baseUrl, 'bob@example.com', 'Bob');
    const ev = await apiReq(srv.baseUrl, '/api/events', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Reconcile Fest', capacity: 20 },
    });
    const eventId = ev.data.event.id;

    // 1. Hold 5 (will confirm), Hold 4 (will cancel hold), Hold 3 (will expire), Hold 2 (remains active)
    const hConfirm = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: alice.token,
      body: { quantity: 5, ttlSeconds: 120 },
    });
    const hCancel = await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: bob.token,
      body: { quantity: 4, ttlSeconds: 120 },
    });
    await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: alice.token,
      body: { quantity: 3, ttlSeconds: 1 },
    });
    await apiReq(srv.baseUrl, `/api/events/${eventId}/holds`, {
      method: 'POST',
      token: bob.token,
      body: { quantity: 2, ttlSeconds: 120 },
    });

    // Confirm hConfirm (5 seats)
    const confirmed = await apiReq(
      srv.baseUrl,
      `/api/holds/${hConfirm.data.hold.id}/confirm`,
      {
        method: 'POST',
        token: alice.token,
        headers: { 'Idempotency-Key': 'rec-1' },
      }
    );
    assert.equal(confirmed.status, 201);

    // Cancel hCancel (4 seats returned)
    const cancelledHold = await apiReq(
      srv.baseUrl,
      `/api/holds/${hCancel.data.hold.id}/cancel`,
      { method: 'POST', token: bob.token }
    );
    assert.equal(cancelledHold.status, 200);

    // Wait for 3-seat hold to expire
    await new Promise((r) => setTimeout(r, 1150));

    let rec = await apiReq(srv.baseUrl, `/api/events/${eventId}/reconcile`, { token: alice.token });
    assert.equal(rec.data.reconciled, true);
    assert.equal(rec.data.confirmedBookings, 5);
    assert.equal(rec.data.activeHolds, 2);
    assert.equal(rec.data.remainingSeats, 13);
    assert.equal(rec.data.computedAvailable, 13);

    // Cancel the confirmed booking twice concurrently (must only refund 5 seats once!)
    const bookingId = confirmed.data.booking.id;
    await Promise.all([
      apiReq(srv.baseUrl, `/api/bookings/${bookingId}/cancel`, {
        method: 'POST',
        token: alice.token,
      }),
      apiReq(srv.baseUrl, `/api/bookings/${bookingId}/cancel`, {
        method: 'POST',
        token: alice.token,
      }),
    ]);

    rec = await apiReq(srv.baseUrl, `/api/events/${eventId}/reconcile`, { token: alice.token });
    assert.equal(rec.data.reconciled, true);
    assert.equal(rec.data.confirmedBookings, 0);
    assert.equal(rec.data.activeHolds, 2);
    assert.equal(rec.data.remainingSeats, 18);
    assert.equal(rec.data.computedAvailable, 18);
  } finally {
    await srv.cleanup();
  }
});
