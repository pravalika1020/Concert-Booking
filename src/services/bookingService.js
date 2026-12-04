import crypto from 'node:crypto';
import { runInTx } from '../db/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { sweepExpiredHolds } from './expiryWorker.js';
import { getConcertById } from './concertService.js';

function computeRequestHash(holdId, payload = {}) {
  const normalized = Object.keys(payload || {})
    .sort()
    .reduce((acc, k) => {
      if (k !== 'idempotencyKey') acc[k] = payload[k];
      return acc;
    }, {});
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ holdId, payload: normalized }))
    .digest('hex');
}

function generateBookingRef() {
  return `CB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export async function confirmHold(prisma, userId, holdId, { idempotencyKey, payload = {} }) {
  const key = String(idempotencyKey || '').trim();
  if (!key || key.length > 200) {
    throw new AppError(
      400,
      'An Idempotency-Key header (or idempotencyKey field) is required to confirm a hold.',
      'MISSING_IDEMPOTENCY_KEY'
    );
  }

  const requestHash = computeRequestHash(holdId, payload);

  const outcome = await runInTx(prisma, async (tx) => {
    // 1. Lock the hold row so concurrent confirms/cancels/expiries serialize cleanly
    const holdRows = await tx.$queryRaw`
      SELECT id, concert_id, user_id, status, total_price_cents, expires_at, created_at, updated_at,
             (expires_at <= NOW()) AS is_expired
      FROM holds
      WHERE id = ${holdId}::uuid
      FOR UPDATE
    `;

    if (!holdRows || holdRows.length === 0) {
      throw new AppError(404, 'Hold not found.', 'HOLD_NOT_FOUND');
    }

    const hold = holdRows[0];

    // 2. G4: Ownership check before inspecting idempotency records
    if (hold.user_id !== userId) {
      throw new AppError(403, 'Forbidden: you do not own this hold.', 'FORBIDDEN');
    }

    // 3. G3: Idempotency check scoped to (user_id, idempotency_key)
    const existingRecord = await tx.idempotencyRecord.findUnique({
      where: {
        userId_idempotencyKey: {
          userId,
          idempotencyKey: key,
        },
      },
    });

    if (existingRecord) {
      if (existingRecord.holdId !== holdId || existingRecord.requestHash !== requestHash) {
        throw new AppError(
          409,
          'Idempotency key was already used for a different hold or payload.',
          'IDEMPOTENCY_KEY_CONFLICT'
        );
      }
      return {
        statusCode: existingRecord.statusCode,
        body: existingRecord.responseJson,
        replayed: true,
      };
    }

    // 4. G2: Check authoritative PostgreSQL clock NOW()
    if (hold.status === 'active' && hold.is_expired) {
      await tx.$executeRaw`
        UPDATE holds SET status = 'expired', updated_at = NOW() WHERE id = ${holdId}::uuid
      `;
      await tx.$executeRaw`
        UPDATE hold_seats SET is_active = false WHERE hold_id = ${holdId}::uuid AND is_active = true
      `;
      return { expiredCommit: true };
    }

    if (hold.status === 'confirmed') {
      throw new AppError(
        409,
        'Hold has already been confirmed with a different idempotency key.',
        'HOLD_ALREADY_CONFIRMED'
      );
    }

    if (hold.status !== 'active') {
      throw new AppError(
        409,
        `Cannot confirm hold because its status is '${hold.status}'.`,
        'HOLD_NOT_ACTIVE'
      );
    }

    // 5. Lock held seat rows in deterministic order
    const heldSeats = await tx.$queryRaw`
      SELECT s.id, s.seat_code, s.row_label, s.seat_number, s.price_cents
      FROM hold_seats hs
      JOIN seats s ON s.id = hs.seat_id
      WHERE hs.hold_id = ${holdId}::uuid AND hs.is_active = true
      ORDER BY s.id ASC
      FOR UPDATE OF s
    `;

    if (!heldSeats || heldSeats.length === 0) {
      throw new AppError(409, 'Hold has no active seats.', 'HOLD_NOT_ACTIVE');
    }

    // 6. Transition hold -> confirmed and release hold_seats active lock
    await tx.$executeRaw`
      UPDATE holds SET status = 'confirmed', updated_at = NOW() WHERE id = ${holdId}::uuid
    `;
    await tx.$executeRaw`
      UPDATE hold_seats SET is_active = false WHERE hold_id = ${holdId}::uuid AND is_active = true
    `;

    // 7. Create booking + booking_seats (protected by uq_active_booking_seat & UNIQUE(hold_id))
    const bookingRef = generateBookingRef();
    const totalPriceCents = heldSeats.reduce((sum, s) => sum + Number(s.price_cents), 0);

    const booking = await tx.booking.create({
      data: {
        bookingRef,
        holdId,
        concertId: hold.concert_id,
        userId,
        status: 'confirmed',
        totalPriceCents,
      },
    });

    await tx.bookingSeat.createMany({
      data: heldSeats.map((s) => ({
        bookingId: booking.id,
        seatId: s.id,
        priceCents: Number(s.price_cents),
        isActive: true,
      })),
    });

    const concert = await tx.concert.findUnique({
      where: { id: hold.concert_id },
      select: {
        id: true,
        name: true,
        artist: true,
        category: true,
        venue: true,
        location: true,
        posterUrl: true,
        startsAt: true,
      },
    });

    const sortedSeats = [...heldSeats].sort((a, b) =>
      a.row_label === b.row_label
        ? Number(a.seat_number) - Number(b.seat_number)
        : a.row_label.localeCompare(b.row_label)
    );

    const responseBody = {
      booking: {
        id: booking.id,
        bookingRef: booking.bookingRef,
        holdId: booking.holdId,
        concertId: booking.concertId,
        userId: booking.userId,
        status: booking.status,
        totalPriceCents: booking.totalPriceCents,
        createdAt: booking.createdAt,
        updatedAt: booking.updatedAt,
        concert,
        seats: sortedSeats.map((s) => ({
          id: s.id,
          seatCode: s.seat_code,
          rowLabel: s.row_label,
          seatNumber: Number(s.seat_number),
          priceCents: Number(s.price_cents),
        })),
      },
    };

    await tx.idempotencyRecord.create({
      data: {
        userId,
        idempotencyKey: key,
        requestHash,
        holdId,
        bookingId: booking.id,
        statusCode: 201,
        responseJson: responseBody,
      },
    });

    return {
      statusCode: 201,
      body: responseBody,
      replayed: false,
    };
  });

  if (outcome?.expiredCommit) {
    throw new AppError(
      409,
      'Hold has expired and its seats were returned to inventory.',
      'HOLD_EXPIRED'
    );
  }

  const concertSummary = await getConcertById(prisma, outcome.body.booking.concertId);
  return {
    ...outcome,
    body: {
      ...outcome.body,
      concert: concertSummary,
    },
  };
}

export async function listMyBookings(prisma, userId) {
  await sweepExpiredHolds(prisma);

  const [holds, bookings, dbNowRows] = await Promise.all([
    prisma.hold.findMany({
      where: { userId },
      include: {
        concert: true,
        holdSeats: {
          include: { seat: true },
          orderBy: [{ seat: { rowLabel: 'asc' } }, { seat: { seatNumber: 'asc' } }],
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.booking.findMany({
      where: { userId },
      include: {
        concert: true,
        bookingSeats: {
          include: { seat: true },
          orderBy: [{ seat: { rowLabel: 'asc' } }, { seat: { seatNumber: 'asc' } }],
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.$queryRaw`SELECT NOW() AS now`,
  ]);

  return {
    holds: holds.map((h) => ({
      id: h.id,
      concertId: h.concertId,
      userId: h.userId,
      status: h.status,
      totalPriceCents: h.totalPriceCents,
      expiresAt: h.expiresAt,
      createdAt: h.createdAt,
      updatedAt: h.updatedAt,
      concert: h.concert,
      seats: h.holdSeats.map((hs) => ({
        id: hs.seat.id,
        seatCode: hs.seat.seatCode,
        rowLabel: hs.seat.rowLabel,
        seatNumber: hs.seat.seatNumber,
        priceCents: hs.seat.priceCents,
      })),
    })),
    bookings: bookings.map((b) => ({
      id: b.id,
      bookingRef: b.bookingRef,
      holdId: b.holdId,
      concertId: b.concertId,
      userId: b.userId,
      status: b.status,
      totalPriceCents: b.totalPriceCents,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      concert: b.concert,
      seats: b.bookingSeats.map((bs) => ({
        id: bs.seat.id,
        seatCode: bs.seat.seatCode,
        rowLabel: bs.seat.rowLabel,
        seatNumber: bs.seat.seatNumber,
        priceCents: bs.seat.priceCents,
      })),
    })),
    serverTime: dbNowRows[0]?.now || new Date(),
  };
}

export async function getBookingById(prisma, userId, bookingId) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      concert: true,
      bookingSeats: {
        include: { seat: true },
        orderBy: [{ seat: { rowLabel: 'asc' } }, { seat: { seatNumber: 'asc' } }],
      },
    },
  });

  if (!booking) {
    throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
  }
  if (booking.userId !== userId) {
    throw new AppError(403, 'Forbidden: you do not own this booking.', 'FORBIDDEN');
  }

  return {
    booking: {
      id: booking.id,
      bookingRef: booking.bookingRef,
      holdId: booking.holdId,
      concertId: booking.concertId,
      userId: booking.userId,
      status: booking.status,
      totalPriceCents: booking.totalPriceCents,
      createdAt: booking.createdAt,
      updatedAt: booking.updatedAt,
      concert: booking.concert,
      seats: booking.bookingSeats.map((bs) => ({
        id: bs.seat.id,
        seatCode: bs.seat.seatCode,
        rowLabel: bs.seat.rowLabel,
        seatNumber: bs.seat.seatNumber,
        priceCents: bs.seat.priceCents,
      })),
    },
  };
}

export async function cancelBooking(prisma, userId, bookingId) {
  const cancelled = await runInTx(prisma, async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, booking_ref, hold_id, concert_id, user_id, status, total_price_cents, created_at, updated_at
      FROM bookings
      WHERE id = ${bookingId}::uuid
      FOR UPDATE
    `;

    if (!rows || rows.length === 0) {
      throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
    }

    const booking = rows[0];
    if (booking.user_id !== userId) {
      throw new AppError(403, 'Forbidden: you do not own this booking.', 'FORBIDDEN');
    }

    let finalBooking = booking;
    if (booking.status === 'confirmed') {
      const [updated] = await tx.$queryRaw`
        UPDATE bookings
        SET status = 'cancelled', updated_at = NOW()
        WHERE id = ${bookingId}::uuid AND status = 'confirmed'
        RETURNING id, booking_ref, hold_id, concert_id, user_id, status, total_price_cents, created_at, updated_at
      `;
      await tx.$executeRaw`
        UPDATE booking_seats SET is_active = false WHERE booking_id = ${bookingId}::uuid AND is_active = true
      `;
      finalBooking = updated || booking;
    }

    return {
      booking: {
        id: finalBooking.id,
        bookingRef: finalBooking.booking_ref,
        holdId: finalBooking.hold_id,
        concertId: finalBooking.concert_id,
        userId: finalBooking.user_id,
        status: finalBooking.status,
        totalPriceCents: Number(finalBooking.total_price_cents),
        createdAt: finalBooking.created_at,
        updatedAt: finalBooking.updated_at,
      },
    };
  });

  const concert = await getConcertById(prisma, cancelled.booking.concertId);
  return { ...cancelled, concert };
}
