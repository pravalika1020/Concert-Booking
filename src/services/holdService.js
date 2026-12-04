import { runInTx } from '../db/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { expireLapsedHoldsInTx } from './expiryWorker.js';
import { getConcertById } from './concertService.js';

export async function placeHold(prisma, userId, concertId, input) {
  const ttlSeconds = Number(input.ttlSeconds ?? 120);

  const created = await runInTx(prisma, async (tx) => {
    // 1. Lock parent concert row in SHARE mode so concurrent holds on different seats proceed in parallel
    const concerts = await tx.$queryRaw`
      SELECT id, total_capacity
      FROM concerts
      WHERE id = ${concertId}::uuid
      FOR SHARE
    `;
    if (!concerts || concerts.length === 0) {
      throw new AppError(404, 'Concert not found.', 'CONCERT_NOT_FOUND');
    }

    // 2. Lazy expiry inside transaction using PostgreSQL NOW()
    await expireLapsedHoldsInTx(tx, concertId);

    // 3. Resolve & deterministically lock requested seat rows
    let lockedSeats = [];
    if (input.seatIds && input.seatIds.length > 0) {
      const uniqueIds = [...new Set(input.seatIds)];
      lockedSeats = await tx.$queryRaw`
        SELECT id, seat_code, row_label, seat_number, price_cents
        FROM seats
        WHERE concert_id = ${concertId}::uuid
          AND id = ANY(${uniqueIds}::uuid[])
        ORDER BY id ASC
        FOR UPDATE
      `;
      if (lockedSeats.length !== uniqueIds.length) {
        throw new AppError(
          400,
          'One or more selected seats do not belong to this concert.',
          'INVALID_SEATS'
        );
      }
    } else if (input.seatCodes && input.seatCodes.length > 0) {
      const uniqueCodes = [...new Set(input.seatCodes.map((c) => c.trim().toUpperCase()))];
      lockedSeats = await tx.$queryRaw`
        SELECT id, seat_code, row_label, seat_number, price_cents
        FROM seats
        WHERE concert_id = ${concertId}::uuid
          AND UPPER(seat_code) = ANY(${uniqueCodes}::text[])
        ORDER BY id ASC
        FOR UPDATE
      `;
      if (lockedSeats.length !== uniqueCodes.length) {
        throw new AppError(
          400,
          'One or more requested seat codes do not exist for this concert.',
          'INVALID_SEATS'
        );
      }
    } else {
      const qty = Number(input.quantity);
      // Lock free candidate seats atomically using FOR UPDATE SKIP LOCKED so concurrent buyers
      // claim distinct seats in parallel without queueing behind a global table/concert lock.
      lockedSeats = await tx.$queryRaw`
        SELECT s.id, s.seat_code, s.row_label, s.seat_number, s.price_cents
        FROM seats s
        WHERE s.concert_id = ${concertId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM hold_seats hs
            JOIN holds h ON h.id = hs.hold_id
            WHERE hs.seat_id = s.id AND hs.is_active = true AND h.status = 'active' AND h.expires_at > NOW()
          )
          AND NOT EXISTS (
            SELECT 1 FROM booking_seats bs
            JOIN bookings b ON b.id = bs.booking_id
            WHERE bs.seat_id = s.id AND bs.is_active = true AND b.status = 'confirmed'
          )
        ORDER BY LENGTH(s.row_label) ASC, s.row_label ASC, s.seat_number ASC, s.id ASC
        LIMIT ${qty}
        FOR UPDATE OF s SKIP LOCKED
      `;

      if (lockedSeats.length < qty) {
        throw new AppError(
          409,
          `Not enough seats available (${lockedSeats.length} available, ${qty} requested).`,
          'INSUFFICIENT_SEATS'
        );
      }
    }

    const seatIds = lockedSeats.map((s) => s.id);

    // 4. Verify none of the locked seats are actively held or confirmed
    const conflicting = await tx.$queryRaw`
      SELECT s.seat_code
      FROM seats s
      WHERE s.id = ANY(${seatIds}::uuid[])
        AND (
          EXISTS (
            SELECT 1 FROM hold_seats hs
            JOIN holds h ON h.id = hs.hold_id
            WHERE hs.seat_id = s.id AND hs.is_active = true AND h.status = 'active' AND h.expires_at > NOW()
          )
          OR EXISTS (
            SELECT 1 FROM booking_seats bs
            JOIN bookings b ON b.id = bs.booking_id
            WHERE bs.seat_id = s.id AND bs.is_active = true AND b.status = 'confirmed'
          )
        )
    `;

    if (conflicting.length > 0) {
      const takenCodes = conflicting.map((r) => r.seat_code);
      throw new AppError(
        409,
        `Seat(s) ${takenCodes.join(', ')} are no longer available. Please choose different seats.`,
        'SEAT_UNAVAILABLE',
        { takenSeats: takenCodes }
      );
    }

    // 5. Compute authoritative total price from database seat rows
    const totalPriceCents = lockedSeats.reduce((sum, s) => sum + Number(s.price_cents), 0);

    // 6. Insert hold with PostgreSQL NOW() authoritative expiration timestamp
    const [holdRow] = await tx.$queryRaw`
      INSERT INTO holds (
        id, concert_id, user_id, status, total_price_cents, expires_at, created_at, updated_at
      )
      VALUES (
        gen_random_uuid(),
        ${concertId}::uuid,
        ${userId}::uuid,
        'active',
        ${totalPriceCents},
        NOW() + (${ttlSeconds} * INTERVAL '1 second'),
        NOW(),
        NOW()
      )
      RETURNING id, concert_id, user_id, status, total_price_cents, expires_at, created_at, updated_at
    `;

    await tx.holdSeat.createMany({
      data: lockedSeats.map((s) => ({
        holdId: holdRow.id,
        seatId: s.id,
        isActive: true,
      })),
    });

    const sortedSeats = [...lockedSeats].sort((a, b) =>
      a.row_label === b.row_label
        ? Number(a.seat_number) - Number(b.seat_number)
        : a.row_label.localeCompare(b.row_label)
    );

    return {
      hold: {
        id: holdRow.id,
        concertId: holdRow.concert_id,
        userId: holdRow.user_id,
        status: holdRow.status,
        totalPriceCents: Number(holdRow.total_price_cents),
        expiresAt: holdRow.expires_at,
        createdAt: holdRow.created_at,
        updatedAt: holdRow.updated_at,
        seats: sortedSeats.map((s) => ({
          id: s.id,
          seatCode: s.seat_code,
          rowLabel: s.row_label,
          seatNumber: Number(s.seat_number),
          priceCents: Number(s.price_cents),
        })),
      },
    };
  });

  const concert = await getConcertById(prisma, concertId);
  return {
    ...created,
    concert,
  };
}

export async function getHoldById(prisma, userId, holdId) {
  await runInTx(prisma, (tx) => expireLapsedHoldsInTx(tx));

  const hold = await prisma.hold.findUnique({
    where: { id: holdId },
    include: {
      concert: true,
      holdSeats: {
        include: { seat: true },
        orderBy: [{ seat: { rowLabel: 'asc' } }, { seat: { seatNumber: 'asc' } }],
      },
    },
  });

  if (!hold) {
    throw new AppError(404, 'Hold not found.', 'HOLD_NOT_FOUND');
  }
  if (hold.userId !== userId) {
    throw new AppError(403, 'Forbidden: you do not own this hold.', 'FORBIDDEN');
  }

  const dbNowRows = await prisma.$queryRaw`SELECT NOW() AS now`;
  const serverTime = dbNowRows?.[0]?.now || new Date();

  return {
    serverTime,
    hold: {
      id: hold.id,
      concertId: hold.concertId,
      userId: hold.userId,
      status: hold.status,
      totalPriceCents: hold.totalPriceCents,
      expiresAt: hold.expiresAt,
      createdAt: hold.createdAt,
      updatedAt: hold.updatedAt,
      concert: hold.concert,
      seats: hold.holdSeats.map((hs) => ({
        id: hs.seat.id,
        seatCode: hs.seat.seatCode,
        rowLabel: hs.seat.rowLabel,
        seatNumber: hs.seat.seatNumber,
        priceCents: hs.seat.priceCents,
      })),
    },
  };
}

export async function cancelHold(prisma, userId, holdId) {
  const outcome = await runInTx(prisma, async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, concert_id, user_id, status, total_price_cents, expires_at, created_at, updated_at,
             (expires_at <= NOW()) AS is_expired
      FROM holds
      WHERE id = ${holdId}::uuid
      FOR UPDATE
    `;

    if (!rows || rows.length === 0) {
      throw new AppError(404, 'Hold not found.', 'HOLD_NOT_FOUND');
    }

    const hold = rows[0];
    if (hold.user_id !== userId) {
      throw new AppError(403, 'Forbidden: you do not own this hold.', 'FORBIDDEN');
    }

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
        'Hold is already confirmed; cancel the booking instead.',
        'HOLD_ALREADY_CONFIRMED'
      );
    }

    if (hold.status === 'expired') {
      throw new AppError(409, 'Hold has already expired.', 'HOLD_EXPIRED');
    }

    let finalHold = hold;
    if (hold.status === 'active') {
      const [updated] = await tx.$queryRaw`
        UPDATE holds
        SET status = 'cancelled', updated_at = NOW()
        WHERE id = ${holdId}::uuid AND status = 'active'
        RETURNING id, concert_id, user_id, status, total_price_cents, expires_at, created_at, updated_at
      `;
      await tx.$executeRaw`
        UPDATE hold_seats SET is_active = false WHERE hold_id = ${holdId}::uuid AND is_active = true
      `;
      finalHold = updated || hold;
    }

    return {
      hold: {
        id: finalHold.id,
        concertId: finalHold.concert_id,
        userId: finalHold.user_id,
        status: finalHold.status,
        totalPriceCents: Number(finalHold.total_price_cents),
        expiresAt: finalHold.expires_at,
        createdAt: finalHold.created_at,
        updatedAt: finalHold.updated_at,
      },
    };
  });

  if (outcome?.expiredCommit) {
    throw new AppError(
      409,
      'Hold has already expired and its seats were returned to inventory.',
      'HOLD_EXPIRED'
    );
  }

  const concert = await getConcertById(prisma, outcome.hold.concertId);
  return { ...outcome, concert };
}
