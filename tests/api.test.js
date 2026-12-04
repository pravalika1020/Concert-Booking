import 'dotenv/config';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { runInTx } from '../src/db/prisma.js';
import { sweepExpiredHolds } from '../src/services/expiryWorker.js';
import { reconcileConcert } from '../src/services/concertService.js';

function buildTestDbUrl() {
  const raw = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!raw) {
    throw new Error('TEST_DATABASE_URL or DATABASE_URL is required to run PostgreSQL tests.');
  }
  const url = new URL(raw);
  // Use Neon PgBouncer pooler in test burst so 100 concurrent requests multiplex smoothly
  if (url.hostname.includes('.neon.tech') && !url.hostname.includes('-pooler.')) {
    url.hostname = url.hostname.replace('.c-', '-pooler.c-');
  }
  url.searchParams.set('connection_limit', '25');
  url.searchParams.set('pool_timeout', '45');
  return url.toString();
}

let ctx;

async function resetDb() {
  await ctx.prisma.$executeRawUnsafe(
    'TRUNCATE TABLE revoked_tokens, idempotency_records, booking_seats, bookings, hold_seats, holds, seats, concerts, users CASCADE'
  );
}

async function registerUser(
  email,
  { name = 'Test User', password = 'password123', role = 'attendee' } = {}
) {
  const res = await request(ctx.app)
    .post('/api/auth/register')
    .send({ email, name, password, role });
  expect(res.status).toBe(201);
  return { user: res.body.user, token: res.body.token };
}

async function createSampleConcert(organizerToken, overrides = {}) {
  const res = await request(ctx.app)
    .post('/api/events')
    .set('Authorization', `Bearer ${organizerToken}`)
    .send({
      name: 'Neon Arena Live',
      artist: 'The Test Quintet',
      category: 'Rock',
      venue: 'Main Stage',
      location: 'Hyderabad',
      startsAt: '2026-12-25T20:00:00Z',
      ticketPriceCents: 150000,
      totalCapacity: 10,
      seatsPerRow: 5,
      ...overrides,
    });
  expect(res.status).toBe(201);
  return res.body.concert;
}

describe('ConcertBooking PostgreSQL Functional, Concurrency, Security & Reconciliation Suite', () => {
  beforeAll(async () => {
    ctx = createApp({
      databaseUrl: buildTestDbUrl(),
      sweeperIntervalMs: 0,
      authRateLimitMax: 500,
    });
    await ctx.prisma.$connect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    if (ctx) await ctx.close();
  });

  // ---------------------------------------------------------------------------
  // Functional Tests
  // ---------------------------------------------------------------------------
  it('supports registration, login, invalid login, concert CRUD, seat map, hold, confirm, cancel, and my bookings', async () => {
    const org = await registerUser('org@test.com', { name: 'Organiser', role: 'organizer' });
    const fan = await registerUser('fan@test.com', { name: 'Fan User', role: 'attendee' });

    // Invalid login returns 401
    const badLogin = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'fan@test.com', password: 'wrongpassword' });
    expect(badLogin.status).toBe(401);

    // Valid login returns JWT + user
    const goodLogin = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'fan@test.com', password: 'password123' });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.token).toBeTruthy();

    // Organiser creates & updates concert
    const concert = await createSampleConcert(org.token, { totalCapacity: 8, seatsPerRow: 4 });
    const editRes = await request(ctx.app)
      .put(`/api/events/${concert.id}`)
      .set('Authorization', `Bearer ${org.token}`)
      .send({ venue: 'Grand Dome' });
    expect(editRes.status).toBe(200);
    expect(editRes.body.concert.venue).toBe('Grand Dome');

    // Browse & inspect numbered seats (A1..A4, B1..B4)
    const listRes = await request(ctx.app).get('/api/events?q=Neon');
    expect(listRes.status).toBe(200);
    expect(listRes.body.concerts).toHaveLength(1);

    const availRes = await request(ctx.app)
      .get(`/api/events/${concert.id}/availability`)
      .set('Authorization', `Bearer ${fan.token}`);
    expect(availRes.status).toBe(200);
    expect(availRes.body.seats.map((s) => s.seatCode)).toEqual([
      'A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4',
    ]);

    // Hold specific numbered seats A1, B2
    const holdRes = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ seatCodes: ['A1', 'B2'], ttlSeconds: 120 });
    expect(holdRes.status).toBe(201);
    expect(holdRes.body.hold.seats.map((s) => s.seatCode)).toEqual(['A1', 'B2']);

    // Hold cancellation returns seats
    const cancelHoldRes = await request(ctx.app)
      .delete(`/api/holds/${holdRes.body.hold.id}`)
      .set('Authorization', `Bearer ${fan.token}`);
    expect(cancelHoldRes.status).toBe(200);
    expect(cancelHoldRes.body.concert.availableCount).toBe(8);

    // Hold again and confirm into booking
    const hold2 = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ seatCodes: ['A2', 'A3'], ttlSeconds: 120 });
    expect(hold2.status).toBe(201);

    const confirmRes = await request(ctx.app)
      .post(`/api/holds/${hold2.body.hold.id}/confirm`)
      .set('Authorization', `Bearer ${fan.token}`)
      .set('Idempotency-Key', 'fn-confirm-1')
      .send({});
    expect(confirmRes.status).toBe(201);
    const bookingId = confirmRes.body.booking.id;
    expect(confirmRes.body.booking.seats.map((s) => s.seatCode)).toEqual(['A2', 'A3']);

    // My bookings & get single booking
    const myRes = await request(ctx.app)
      .get('/api/bookings/me')
      .set('Authorization', `Bearer ${fan.token}`);
    expect(myRes.status).toBe(200);
    expect(myRes.body.bookings).toHaveLength(1);

    const singleRes = await request(ctx.app)
      .get(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${fan.token}`);
    expect(singleRes.status).toBe(200);
    expect(singleRes.body.booking.bookingRef).toMatch(/^CB-/);

    // Cancel booking releases seats
    const cancelBookingRes = await request(ctx.app)
      .delete(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${fan.token}`);
    expect(cancelBookingRes.status).toBe(200);
    expect(cancelBookingRes.body.concert.availableCount).toBe(8);
  });

  // ---------------------------------------------------------------------------
  // Concurrency Tests (1 - 10)
  // ---------------------------------------------------------------------------
  it('Concurrency #1 & #3: Two users holding the exact same seat and overlapping seats simultaneously', async () => {
    const org = await registerUser('org@test.com', { role: 'organizer' });
    const u1 = await registerUser('u1@test.com');
    const u2 = await registerUser('u2@test.com');
    const concert = await createSampleConcert(org.token, { totalCapacity: 6, seatsPerRow: 3 });

    // #1: Both try to hold A1 at the exact same instant
    const [same1, same2] = await Promise.all([
      request(ctx.app)
        .post(`/api/events/${concert.id}/holds`)
        .set('Authorization', `Bearer ${u1.token}`)
        .send({ seatCodes: ['A1'] }),
      request(ctx.app)
        .post(`/api/events/${concert.id}/holds`)
        .set('Authorization', `Bearer ${u2.token}`)
        .send({ seatCodes: ['A1'] }),
    ]);
    expect([same1.status, same2.status].sort()).toEqual([201, 409]);

    // #3: Overlapping seats [A2, A3] vs [A3, B1]
    const [ov1, ov2] = await Promise.all([
      request(ctx.app)
        .post(`/api/events/${concert.id}/holds`)
        .set('Authorization', `Bearer ${u1.token}`)
        .send({ seatCodes: ['A2', 'A3'] }),
      request(ctx.app)
        .post(`/api/events/${concert.id}/holds`)
        .set('Authorization', `Bearer ${u2.token}`)
        .send({ seatCodes: ['A3', 'B1'] }),
    ]);
    expect([ov1.status, ov2.status].sort()).toEqual([201, 409]);

    const rec = await reconcileConcert(ctx.prisma, concert.id);
    expect(rec.reconciled).toBe(true);
    expect(rec.doubleAllocatedSeats).toBe(0);
    expect(rec.activeHeldSeats).toBe(3); // A1 + (A2,A3 or A3,B1)
  });

  it('Concurrency #2: 100 concurrent requests attempting to book 10 limited seats (zero oversell)', async () => {
    const org = await registerUser('org@test.com', { role: 'organizer' });
    const concert = await createSampleConcert(org.token, { totalCapacity: 10, seatsPerRow: 5 });

    // Create 10 attendees who each fire 10 concurrent requests = 100 simultaneous hold attempts
    const attendees = await Promise.all(
      Array.from({ length: 10 }, (_, i) => registerUser(`crowd${i}@test.com`))
    );

    const requests = Array.from({ length: 100 }, (_, i) =>
      request(ctx.app)
        .post(`/api/events/${concert.id}/holds`)
        .set('Authorization', `Bearer ${attendees[i % 10].token}`)
        .send({ quantity: 1, ttlSeconds: 120 })
    );

    const replies = await Promise.all(requests);
    const created = replies.filter((r) => r.status === 201);
    const rejected = replies.filter((r) => r.status === 409);

    expect(created.length).toBe(10);
    expect(rejected.length).toBe(90);

    const rec = await reconcileConcert(ctx.prisma, concert.id);
    expect(rec.totalCapacity).toBe(10);
    expect(rec.activeHeldSeats).toBe(10);
    expect(rec.availableSeats).toBe(0);
    expect(rec.doubleAllocatedSeats).toBe(0);
    expect(rec.reconciled).toBe(true);
  });

  it('Concurrency #4, #5 & #6: Simultaneous confirms, idempotent replay, and different keys / payloads', async () => {
    const org = await registerUser('org@test.com', { role: 'organizer' });
    const fan = await registerUser('fan@test.com');
    const concert = await createSampleConcert(org.token, { totalCapacity: 6, seatsPerRow: 3 });

    const holdRes = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ seatCodes: ['A1', 'A2'] });
    const holdId = holdRes.body.hold.id;

    // #4: 8 simultaneous confirms with identical Idempotency-Key
    const key = 'idem-same-key-123';
    const simReplies = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(ctx.app)
          .post(`/api/holds/${holdId}/confirm`)
          .set('Authorization', `Bearer ${fan.token}`)
          .set('Idempotency-Key', key)
          .send({})
      )
    );
    for (const r of simReplies) {
      expect(r.status).toBe(201);
      expect(r.body.booking.id).toBe(simReplies[0].body.booking.id);
    }

    // #5: Sequential retry returns stored booking with Idempotent-Replayed: true
    const seqRetry = await request(ctx.app)
      .post(`/api/holds/${holdId}/confirm`)
      .set('Authorization', `Bearer ${fan.token}`)
      .set('Idempotency-Key', key)
      .send({});
    expect(seqRetry.status).toBe(201);
    expect(seqRetry.headers['idempotent-replayed']).toBe('true');
    expect(seqRetry.body.booking.id).toBe(simReplies[0].body.booking.id);

    // Same key with a DIFFERENT payload returns 409 conflict
    const diffPayload = await request(ctx.app)
      .post(`/api/holds/${holdId}/confirm`)
      .set('Authorization', `Bearer ${fan.token}`)
      .set('Idempotency-Key', key)
      .send({ extraField: 'tampered' });
    expect(diffPayload.status).toBe(409);

    // #6: Confirming the same hold with a DIFFERENT key returns 409 and never creates a second booking
    const diffKey = await request(ctx.app)
      .post(`/api/holds/${holdId}/confirm`)
      .set('Authorization', `Bearer ${fan.token}`)
      .set('Idempotency-Key', 'brand-new-key')
      .send({});
    expect(diffKey.status).toBe(409);

    const bookingCount = await ctx.prisma.booking.count({ where: { holdId } });
    expect(bookingCount).toBe(1);
  });

  it('Concurrency #7, #8 & #9: Expiry vs confirm race, cancel vs confirm race, and multiple expiry workers', async () => {
    const org = await registerUser('org@test.com', { role: 'organizer' });
    const fan = await registerUser('fan@test.com');
    const concert = await createSampleConcert(org.token, { totalCapacity: 6, seatsPerRow: 3 });

    // #7 & #9: Hold with 1s TTL -> wait -> race confirm vs 3 concurrent expiry workers
    const shortHold = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ seatCodes: ['A1'], ttlSeconds: 1 });
    const shortHoldId = shortHold.body.hold.id;

    await new Promise((r) => setTimeout(r, 1250));

    const [confirmRace, w1, w2, w3] = await Promise.all([
      request(ctx.app)
        .post(`/api/holds/${shortHoldId}/confirm`)
        .set('Authorization', `Bearer ${fan.token}`)
        .set('Idempotency-Key', 'race-exp-confirm')
        .send({}),
      sweepExpiredHolds(ctx.prisma),
      sweepExpiredHolds(ctx.prisma),
      sweepExpiredHolds(ctx.prisma),
    ]);
    expect(confirmRace.status).toBe(409);
    // Across all 3 workers + confirmRace, the hold expires cleanly and seat A1 is freed
    expect(w1.length + w2.length + w3.length).toBeLessThanOrEqual(1);

    // #8: Cancel racing with confirm on an active hold
    const activeHold = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ seatCodes: ['A2'], ttlSeconds: 120 });
    const activeHoldId = activeHold.body.hold.id;

    const [cancelRace, confirmRace2] = await Promise.all([
      request(ctx.app)
        .delete(`/api/holds/${activeHoldId}`)
        .set('Authorization', `Bearer ${fan.token}`),
      request(ctx.app)
        .post(`/api/holds/${activeHoldId}/confirm`)
        .set('Authorization', `Bearer ${fan.token}`)
        .set('Idempotency-Key', 'race-cancel-confirm')
        .send({}),
    ]);

    // Exactly one succeeds (200 cancel vs 409 confirm, OR 201 confirm vs 409 cancel)
    expect([cancelRace.status, confirmRace2.status].sort()).toSatisfy(
      (pair) =>
        (pair[0] === 200 && pair[1] === 409) || (pair[0] === 201 && pair[1] === 409)
    );

    const rec = await reconcileConcert(ctx.prisma, concert.id);
    expect(rec.reconciled).toBe(true);
    expect(rec.doubleAllocatedSeats).toBe(0);
  });

  it('Concurrency #10: Transaction failure halfway through multi-seat allocation rolls back completely', async () => {
    const org = await registerUser('org@test.com', { role: 'organizer' });
    const u1 = await registerUser('u1@test.com');
    const u2 = await registerUser('u2@test.com');
    const concert = await createSampleConcert(org.token, { totalCapacity: 4, seatsPerRow: 2 });

    // u1 holds A2
    const h1 = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${u1.token}`)
      .send({ seatCodes: ['A2'] });
    expect(h1.status).toBe(201);

    // u2 requests [A1, A2] -> A1 is free, A2 is held -> entire transaction MUST roll back so A1 stays free!
    const h2 = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${u2.token}`)
      .send({ seatCodes: ['A1', 'A2'] });
    expect(h2.status).toBe(409);

    // Verify A1 is still completely available for u2
    const h3 = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${u2.token}`)
      .send({ seatCodes: ['A1'] });
    expect(h3.status).toBe(201);

    // Verify DB partial unique index uq_active_hold_seat rejects raw duplicate active insert
    const seatA1 = await ctx.prisma.seat.findFirst({
      where: { concertId: concert.id, seatCode: 'A1' },
    });
    await expect(
      ctx.prisma.holdSeat.create({
        data: { holdId: h1.body.hold.id, seatId: seatA1.id, isActive: true },
      })
    ).rejects.toThrow();
  });

  // ---------------------------------------------------------------------------
  // Security & Inventory Reconciliation Tests
  // ---------------------------------------------------------------------------
  it('Security & Inventory: enforces ownership, RBAC, unauthenticated gate, forged userId rejection, and exact reconciliation', async () => {
    const org = await registerUser('org@test.com', { role: 'organizer' });
    const alice = await registerUser('alice@test.com');
    const mallory = await registerUser('mallory@test.com');

    // Unauthenticated access blocked
    expect((await request(ctx.app).get('/api/bookings/me')).status).toBe(401);
    expect((await request(ctx.app).post('/api/events').send({})).status).toBe(401);

    // Non-organiser blocked from organiser endpoints
    const fanCreate = await request(ctx.app)
      .post('/api/events')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        name: 'Unauthorized',
        artist: 'Nobody',
        category: 'Pop',
        venue: 'Hall',
        location: 'City',
        startsAt: '2026-12-30T20:00:00Z',
        ticketPriceCents: 1000,
        totalCapacity: 5,
      });
    expect(fanCreate.status).toBe(403);

    const fanSummary = await request(ctx.app)
      .get('/api/events/organizer/summary')
      .set('Authorization', `Bearer ${alice.token}`);
    expect(fanSummary.status).toBe(403);

    const concert = await createSampleConcert(org.token, { totalCapacity: 10, seatsPerRow: 5 });

    // Forged userId in request body is ignored; hold belongs strictly to JWT user (alice)
    const aliceHold = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ seatCodes: ['A1', 'A2'], userId: mallory.user.id });
    expect(aliceHold.status).toBe(201);
    expect(aliceHold.body.hold.userId).toBe(alice.user.id);
    const holdId = aliceHold.body.hold.id;

    // Mallory cannot inspect, confirm, or cancel Alice's hold
    expect(
      (
        await request(ctx.app)
          .get(`/api/holds/${holdId}`)
          .set('Authorization', `Bearer ${mallory.token}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(ctx.app)
          .post(`/api/holds/${holdId}/confirm`)
          .set('Authorization', `Bearer ${mallory.token}`)
          .set('Idempotency-Key', 'mallory-steal')
          .send({ userId: alice.user.id })
      ).status
    ).toBe(403);
    expect(
      (
        await request(ctx.app)
          .delete(`/api/holds/${holdId}`)
          .set('Authorization', `Bearer ${mallory.token}`)
      ).status
    ).toBe(403);

    // Alice confirms hold
    const confirm = await request(ctx.app)
      .post(`/api/holds/${holdId}/confirm`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Idempotency-Key', 'alice-confirm')
      .send({});
    expect(confirm.status).toBe(201);
    const bookingId = confirm.body.booking.id;

    // Mallory cannot view or cancel Alice's booking
    expect(
      (
        await request(ctx.app)
          .get(`/api/bookings/${bookingId}`)
          .set('Authorization', `Bearer ${mallory.token}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(ctx.app)
          .delete(`/api/bookings/${bookingId}`)
          .set('Authorization', `Bearer ${mallory.token}`)
      ).status
    ).toBe(403);

    // Independent inventory reconciliation check: displayed availability === DB counts
    const avail = await request(ctx.app).get(`/api/events/${concert.id}/availability`);
    const rec = await reconcileConcert(ctx.prisma, concert.id);
    expect(rec.reconciled).toBe(true);
    expect(avail.body.concert.availableCount).toBe(rec.availableSeats);
    expect(avail.body.concert.confirmedBookedCount).toBe(2);
    expect(avail.body.concert.availableCount).toBe(8);

    // Organizer dashboard summary reflects confirmed seat count & revenue
    const summaryRes = await request(ctx.app)
      .get('/api/events/organizer/summary')
      .set('Authorization', `Bearer ${org.token}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.totals.confirmedBookedCount).toBe(2);
    expect(summaryRes.body.totals.availableCount).toBe(8);
  });

  it('serves built React SPA, health check, rate limiting, and live SSE stream', async () => {
    const htmlRes = await request(ctx.app).get('/');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers['content-type']).toContain('text/html');

    const healthRes = await request(ctx.app).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.storage).toBe('postgresql');

    // Rate limiting check
    const limitedCtx = createApp({
      databaseUrl: buildTestDbUrl(),
      sweeperIntervalMs: 0,
      authRateLimitMax: 2,
    });
    try {
      await request(limitedCtx.app).post('/api/auth/login').send({ email: 'a@b.com', password: 'x' });
      await request(limitedCtx.app).post('/api/auth/login').send({ email: 'a@b.com', password: 'x' });
      const blocked = await request(limitedCtx.app)
        .post('/api/auth/login')
        .send({ email: 'a@b.com', password: 'x' });
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe('RATE_LIMITED');
    } finally {
      await limitedCtx.close();
    }

    // SSE stream check over HTTP
    const fan = await registerUser('sse@test.com');
    const server = ctx.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address();
    const controller = new AbortController();
    try {
      const sseRes = await fetch(`http://127.0.0.1:${port}/api/events/stream`, {
        headers: { Authorization: `Bearer ${fan.token}` },
        signal: controller.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
      const reader = sseRes.body.getReader();
      const { value } = await reader.read();
      expect(new TextDecoder().decode(value)).toContain('event: connected');
    } finally {
      controller.abort();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('revokes JWT on logout, enforces lazy hold expiry on direct confirm, protects concert delete, and rolls back mid-tx errors', async () => {
    const org = await registerUser('org-ext@test.com', { role: 'organizer' });
    const otherOrg = await registerUser('org-other@test.com', { role: 'organizer' });
    const fan = await registerUser('fan-ext@test.com');

    // 1. JWT revocation on logout
    expect(
      (await request(ctx.app).get('/api/auth/me').set('Authorization', `Bearer ${fan.token}`)).status
    ).toBe(200);
    const logoutRes = await request(ctx.app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${fan.token}`);
    expect(logoutRes.status).toBe(200);
    expect(
      (await request(ctx.app).get('/api/auth/me').set('Authorization', `Bearer ${fan.token}`)).status
    ).toBe(401);

    // Re-authenticate for remaining checks
    const fanLogin = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'fan-ext@test.com', password: 'password123' });
    expect(fanLogin.status).toBe(200);
    const fanToken = fanLogin.body.token;

    // 2. Direct lazy expiry inside confirmHold WITHOUT calling sweepExpiredHolds
    const concert = await createSampleConcert(org.token, { totalCapacity: 6, seatsPerRow: 3 });
    const availBefore = await request(ctx.app).get(`/api/events/${concert.id}/availability`);
    const seatIds = availBefore.body.seats.slice(0, 2).map((s) => s.id);

    const holdRes = await request(ctx.app)
      .post(`/api/events/${concert.id}/holds`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ seatIds });
    expect(holdRes.status).toBe(201);
    const holdId = holdRes.body.hold.id;
    expect(holdRes.body.hold.seats).toHaveLength(2);

    const holdGet = await request(ctx.app)
      .get(`/api/holds/${holdId}`)
      .set('Authorization', `Bearer ${fanToken}`);
    expect(holdGet.status).toBe(200);
    expect(holdGet.body.serverTime).toBeTruthy();

    // 3. Organiser DELETE protection while active hold exists
    expect(
      (
        await request(ctx.app)
          .delete(`/api/events/${concert.id}`)
          .set('Authorization', `Bearer ${fanToken}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(ctx.app)
          .delete(`/api/events/${concert.id}`)
          .set('Authorization', `Bearer ${otherOrg.token}`)
      ).status
    ).toBe(403);
    const conflictDelete = await request(ctx.app)
      .delete(`/api/events/${concert.id}`)
      .set('Authorization', `Bearer ${org.token}`);
    expect(conflictDelete.status).toBe(409);

    // Backdate hold expiration WITHOUT calling sweepExpiredHolds
    await ctx.prisma.$executeRaw`
      UPDATE holds SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = ${holdId}::uuid
    `;

    const confirmExpired = await request(ctx.app)
      .post(`/api/holds/${holdId}/confirm`)
      .set('Authorization', `Bearer ${fanToken}`)
      .set('Idempotency-Key', 'direct-expired-confirm')
      .send({});
    expect(confirmExpired.status).toBe(409);
    expect(confirmExpired.body.code).toBe('HOLD_EXPIRED');

    // Seats must already be released lazily and reconcilable
    const recAfterExpire = await reconcileConcert(ctx.prisma, concert.id);
    expect(recAfterExpire.reconciled).toBe(true);
    expect(recAfterExpire.availableSeats).toBe(6);
    expect(recAfterExpire.activeHeldSeats).toBe(0);

    // 4. Mid-transaction failure rollback leaves DB clean
    await expect(
      runInTx(ctx.prisma, async (tx) => {
        await tx.hold.create({
          data: {
            concertId: concert.id,
            userId: fan.user.id,
            status: 'active',
            totalPriceCents: 150000,
            expiresAt: new Date(Date.now() + 120_000),
          },
        });
        throw new Error('SIMULATED_MID_TX_ABORT');
      })
    ).rejects.toThrow('SIMULATED_MID_TX_ABORT');

    const activeHoldCount = await ctx.prisma.hold.count({
      where: { concertId: concert.id, status: 'active' },
    });
    expect(activeHoldCount).toBe(0);

    // 5. Organiser DELETE succeeds now that no active holds or bookings exist
    const deletedRes = await request(ctx.app)
      .delete(`/api/events/${concert.id}`)
      .set('Authorization', `Bearer ${org.token}`);
    expect(deletedRes.status).toBe(200);
    expect(deletedRes.body.ok).toBe(true);

    const afterDelete = await request(ctx.app).get(`/api/events/${concert.id}`);
    expect(afterDelete.status).toBe(404);
  });
});
