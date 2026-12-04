import { runInTx } from '../db/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { sweepExpiredHolds, expireLapsedHoldsInTx } from './expiryWorker.js';
import { generateSeatSpecs } from './seatLayout.js';

function formatConcertSummary(row) {
  const totalCapacity = Number(row.total_capacity);
  const activeHeldCount = Number(row.active_held_count || 0);
  const confirmedBookedCount = Number(row.confirmed_booked_count || 0);
  const availableCount = totalCapacity - activeHeldCount - confirmedBookedCount;

  return {
    id: row.id,
    organizerId: row.organizer_id,
    organizerName: row.organizer_name,
    name: row.name,
    artist: row.artist,
    category: row.category,
    venue: row.venue,
    location: row.location,
    posterUrl: row.poster_url,
    description: row.description,
    startsAt: row.starts_at,
    ticketPriceCents: Number(row.ticket_price_cents),
    totalCapacity,
    availableCount,
    activeHeldCount,
    confirmedBookedCount,
    reconciled:
      availableCount >= 0 &&
      activeHeldCount + confirmedBookedCount <= totalCapacity &&
      availableCount === totalCapacity - activeHeldCount - confirmedBookedCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listConcerts(prisma, { q = '', category = '', location = '', sort = 'date_asc' } = {}) {
  await sweepExpiredHolds(prisma);

  const search = q.trim() ? `%${q.trim().toLowerCase()}%` : null;
  const catFilter = category.trim() && category !== 'all' ? category.trim().toLowerCase() : null;
  const locFilter = location.trim() && location !== 'all' ? location.trim().toLowerCase() : null;

  const rows = await prisma.$queryRaw`
    SELECT
      c.*,
      u.name AS organizer_name,
      COALESCE((
        SELECT COUNT(*)::int
        FROM hold_seats hs
        JOIN holds h ON h.id = hs.hold_id
        WHERE h.concert_id = c.id
          AND hs.is_active = true
          AND h.status = 'active'
          AND h.expires_at > NOW()
      ), 0) AS active_held_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM booking_seats bs
        JOIN bookings b ON b.id = bs.booking_id
        WHERE b.concert_id = c.id
          AND bs.is_active = true
          AND b.status = 'confirmed'
      ), 0) AS confirmed_booked_count
    FROM concerts c
    JOIN users u ON u.id = c.organizer_id
    WHERE (${search}::text IS NULL OR LOWER(c.name) LIKE ${search} OR LOWER(c.artist) LIKE ${search} OR LOWER(c.venue) LIKE ${search} OR LOWER(c.location) LIKE ${search})
      AND (${catFilter}::text IS NULL OR LOWER(c.category) = ${catFilter})
      AND (${locFilter}::text IS NULL OR LOWER(c.location) = ${locFilter})
    ORDER BY c.starts_at ASC, c.created_at DESC
  `;

  const formatted = rows.map(formatConcertSummary);

  if (sort === 'price_asc') {
    formatted.sort((a, b) => a.ticketPriceCents - b.ticketPriceCents);
  } else if (sort === 'price_desc') {
    formatted.sort((a, b) => b.ticketPriceCents - a.ticketPriceCents);
  } else if (sort === 'availability_desc') {
    formatted.sort((a, b) => b.availableCount - a.availableCount);
  }

  return formatted;
}

export async function getConcertById(prisma, concertId) {
  await sweepExpiredHolds(prisma, concertId);

  const rows = await prisma.$queryRaw`
    SELECT
      c.*,
      u.name AS organizer_name,
      COALESCE((
        SELECT COUNT(*)::int
        FROM hold_seats hs
        JOIN holds h ON h.id = hs.hold_id
        WHERE h.concert_id = c.id
          AND hs.is_active = true
          AND h.status = 'active'
          AND h.expires_at > NOW()
      ), 0) AS active_held_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM booking_seats bs
        JOIN bookings b ON b.id = bs.booking_id
        WHERE b.concert_id = c.id
          AND bs.is_active = true
          AND b.status = 'confirmed'
      ), 0) AS confirmed_booked_count
    FROM concerts c
    JOIN users u ON u.id = c.organizer_id
    WHERE c.id = ${concertId}::uuid
  `;

  if (!rows || rows.length === 0) {
    throw new AppError(404, 'Concert not found.', 'CONCERT_NOT_FOUND');
  }
  return formatConcertSummary(rows[0]);
}

export async function getConcertAvailability(prisma, concertId, currentUserId = null) {
  const concert = await getConcertById(prisma, concertId);

  const seatRows = await prisma.$queryRaw`
    SELECT
      s.id,
      s.row_label,
      s.seat_number,
      s.seat_code,
      s.price_cents,
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM booking_seats bs
          JOIN bookings b ON b.id = bs.booking_id
          WHERE bs.seat_id = s.id AND bs.is_active = true AND b.status = 'confirmed'
        ) THEN 'booked'
        WHEN EXISTS (
          SELECT 1
          FROM hold_seats hs
          JOIN holds h ON h.id = hs.hold_id
          WHERE hs.seat_id = s.id AND hs.is_active = true AND h.status = 'active' AND h.expires_at > NOW()
        ) THEN 'held'
        ELSE 'available'
      END AS status,
      (
        SELECT h.user_id::text
        FROM hold_seats hs
        JOIN holds h ON h.id = hs.hold_id
        WHERE hs.seat_id = s.id AND hs.is_active = true AND h.status = 'active' AND h.expires_at > NOW()
        LIMIT 1
      ) AS held_by_user_id,
      (
        SELECT h.expires_at
        FROM hold_seats hs
        JOIN holds h ON h.id = hs.hold_id
        WHERE hs.seat_id = s.id AND hs.is_active = true AND h.status = 'active' AND h.expires_at > NOW()
        LIMIT 1
      ) AS held_until
    FROM seats s
    WHERE s.concert_id = ${concertId}::uuid
    ORDER BY LENGTH(s.row_label) ASC, s.row_label ASC, s.seat_number ASC
  `;

  const seats = seatRows.map((s) => ({
    id: s.id,
    rowLabel: s.row_label,
    seatNumber: Number(s.seat_number),
    seatCode: s.seat_code,
    priceCents: Number(s.price_cents),
    status: s.status,
    heldByMe: Boolean(currentUserId && s.held_by_user_id === currentUserId),
    heldUntil: s.held_until || null,
  }));

  const dbNowRows = await prisma.$queryRaw`SELECT NOW() AS now`;

  return {
    concert,
    seats,
    serverTime: dbNowRows[0]?.now || new Date(),
  };
}

export async function createConcert(prisma, organizerId, input) {
  const startsAtDate = new Date(input.startsAt);
  if (Number.isNaN(startsAtDate.getTime())) {
    throw new AppError(400, 'Invalid startsAt date/time.', 'VALIDATION_ERROR');
  }

  const created = await runInTx(prisma, async (tx) => {
    const concert = await tx.concert.create({
      data: {
        organizerId,
        name: input.name,
        artist: input.artist,
        category: input.category,
        venue: input.venue,
        location: input.location,
        posterUrl: input.posterUrl || '',
        description: input.description || '',
        startsAt: startsAtDate,
        ticketPriceCents: input.ticketPriceCents,
        totalCapacity: input.totalCapacity,
      },
    });

    const seatSpecs = generateSeatSpecs(
      concert.id,
      input.totalCapacity,
      input.ticketPriceCents,
      input.seatsPerRow || 10
    );

    await tx.seat.createMany({
      data: seatSpecs,
    });

    return concert;
  });

  return getConcertById(prisma, created.id);
}

export async function updateConcert(prisma, organizerId, concertId, input) {
  const existing = await prisma.concert.findUnique({
    where: { id: concertId },
    select: { id: true, organizerId: true },
  });
  if (!existing) {
    throw new AppError(404, 'Concert not found.', 'CONCERT_NOT_FOUND');
  }
  if (existing.organizerId !== organizerId) {
    throw new AppError(403, 'Forbidden: you can only edit concerts you created.', 'FORBIDDEN');
  }

  const data = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.artist !== undefined) data.artist = input.artist;
  if (input.category !== undefined) data.category = input.category;
  if (input.venue !== undefined) data.venue = input.venue;
  if (input.location !== undefined) data.location = input.location;
  if (input.posterUrl !== undefined) data.posterUrl = input.posterUrl;
  if (input.description !== undefined) data.description = input.description;
  if (input.startsAt !== undefined) {
    const d = new Date(input.startsAt);
    if (Number.isNaN(d.getTime())) {
      throw new AppError(400, 'Invalid startsAt date/time.', 'VALIDATION_ERROR');
    }
    data.startsAt = d;
  }
  if (input.ticketPriceCents !== undefined) data.ticketPriceCents = input.ticketPriceCents;

  await prisma.concert.update({
    where: { id: concertId },
    data,
  });

  return getConcertById(prisma, concertId);
}

/**
 * Deletes an organiser-owned concert when it has no active holds or confirmed bookings.
 */
export async function deleteConcert(prisma, organizerId, concertId) {
  return runInTx(prisma, async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, organizer_id, name
      FROM concerts
      WHERE id = ${concertId}::uuid
      FOR UPDATE
    `;
    if (!rows || rows.length === 0) {
      throw new AppError(404, 'Concert not found.', 'CONCERT_NOT_FOUND');
    }

    const concert = rows[0];
    if (concert.organizer_id !== organizerId) {
      throw new AppError(403, 'Forbidden: you can only delete concerts you created.', 'FORBIDDEN');
    }

    await expireLapsedHoldsInTx(tx, concertId);

    const [counts] = await tx.$queryRaw`
      SELECT
        (
          SELECT COUNT(*)::int
          FROM holds
          WHERE concert_id = ${concertId}::uuid
            AND status = 'active'
            AND expires_at > NOW()
        ) AS active_holds,
        (
          SELECT COUNT(*)::int
          FROM bookings
          WHERE concert_id = ${concertId}::uuid
            AND status = 'confirmed'
        ) AS confirmed_bookings
    `;

    if (Number(counts.active_holds) > 0 || Number(counts.confirmed_bookings) > 0) {
      throw new AppError(
        409,
        'Cannot delete a concert that has active holds or confirmed bookings.',
        'CONCERT_HAS_ACTIVE_RESERVATIONS'
      );
    }

    // Remove cancelled bookings first so Booking -> Hold FK does not block cascading concert deletion.
    await tx.booking.deleteMany({ where: { concertId } });
    await tx.concert.delete({ where: { id: concertId } });

    return { deletedId: concertId, name: concert.name };
  });
}

export async function getOrganizerDashboard(prisma, organizerId) {
  await sweepExpiredHolds(prisma);

  const concerts = await prisma.$queryRaw`
    SELECT
      c.*,
      u.name AS organizer_name,
      COALESCE((
        SELECT COUNT(*)::int
        FROM hold_seats hs
        JOIN holds h ON h.id = hs.hold_id
        WHERE h.concert_id = c.id AND hs.is_active = true AND h.status = 'active' AND h.expires_at > NOW()
      ), 0) AS active_held_count,
      COALESCE((
        SELECT COUNT(*)::int
        FROM booking_seats bs
        JOIN bookings b ON b.id = bs.booking_id
        WHERE b.concert_id = c.id AND bs.is_active = true AND b.status = 'confirmed'
      ), 0) AS confirmed_booked_count,
      COALESCE((
        SELECT SUM(b.total_price_cents)::bigint
        FROM bookings b
        WHERE b.concert_id = c.id AND b.status = 'confirmed'
      ), 0) AS confirmed_revenue_cents
    FROM concerts c
    JOIN users u ON u.id = c.organizer_id
    WHERE c.organizer_id = ${organizerId}::uuid
    ORDER BY c.created_at DESC
  `;

  const items = concerts.map((r) => ({
    ...formatConcertSummary(r),
    confirmedRevenueCents: Number(r.confirmed_revenue_cents || 0),
  }));

  const totals = items.reduce(
    (acc, item) => ({
      concertsCount: acc.concertsCount + 1,
      totalCapacity: acc.totalCapacity + item.totalCapacity,
      availableCount: acc.availableCount + item.availableCount,
      activeHeldCount: acc.activeHeldCount + item.activeHeldCount,
      confirmedBookedCount: acc.confirmedBookedCount + item.confirmedBookedCount,
      confirmedRevenueCents: acc.confirmedRevenueCents + item.confirmedRevenueCents,
    }),
    {
      concertsCount: 0,
      totalCapacity: 0,
      availableCount: 0,
      activeHeldCount: 0,
      confirmedBookedCount: 0,
      confirmedRevenueCents: 0,
    }
  );

  return { concerts: items, totals };
}

/**
 * Independent reconciliation audit comparing raw seat/allocation tables.
 */
export async function reconcileConcert(prisma, concertId) {
  await sweepExpiredHolds(prisma, concertId);

  const concert = await prisma.concert.findUnique({
    where: { id: concertId },
    select: { id: true, totalCapacity: true },
  });
  if (!concert) {
    throw new AppError(404, 'Concert not found.', 'CONCERT_NOT_FOUND');
  }

  const [counts] = await prisma.$queryRaw`
    SELECT
      (SELECT COUNT(*)::int FROM seats WHERE concert_id = ${concertId}::uuid) AS seat_rows,
      (
        SELECT COUNT(*)::int
        FROM hold_seats hs
        JOIN holds h ON h.id = hs.hold_id
        WHERE h.concert_id = ${concertId}::uuid
          AND hs.is_active = true
          AND h.status = 'active'
          AND h.expires_at > NOW()
      ) AS active_held_seats,
      (
        SELECT COUNT(*)::int
        FROM booking_seats bs
        JOIN bookings b ON b.id = bs.booking_id
        WHERE b.concert_id = ${concertId}::uuid
          AND bs.is_active = true
          AND b.status = 'confirmed'
      ) AS confirmed_booked_seats,
      (
        SELECT COUNT(*)::int
        FROM seats s
        WHERE s.concert_id = ${concertId}::uuid
          AND EXISTS (
            SELECT 1 FROM hold_seats hs JOIN holds h ON h.id = hs.hold_id
            WHERE hs.seat_id = s.id AND hs.is_active = true AND h.status = 'active' AND h.expires_at > NOW()
          )
          AND EXISTS (
            SELECT 1 FROM booking_seats bs JOIN bookings b ON b.id = bs.booking_id
            WHERE bs.seat_id = s.id AND bs.is_active = true AND b.status = 'confirmed'
          )
      ) AS double_allocated_seats
  `;

  const totalCapacity = concert.totalCapacity;
  const seatRows = Number(counts.seat_rows);
  const activeHeldSeats = Number(counts.active_held_seats);
  const confirmedBookedSeats = Number(counts.confirmed_booked_seats);
  const doubleAllocatedSeats = Number(counts.double_allocated_seats);
  const availableSeats = totalCapacity - activeHeldSeats - confirmedBookedSeats;

  return {
    concertId,
    totalCapacity,
    seatRows,
    activeHeldSeats,
    confirmedBookedSeats,
    availableSeats,
    doubleAllocatedSeats,
    reconciled:
      seatRows === totalCapacity &&
      doubleAllocatedSeats === 0 &&
      availableSeats >= 0 &&
      activeHeldSeats + confirmedBookedSeats <= totalCapacity,
  };
}
