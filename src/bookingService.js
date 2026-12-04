import crypto from 'node:crypto';
import { withImmediateTx } from './db.js';
import { AppError } from './auth.js';

export const DEFAULT_HOLD_TTL_SECONDS = 120;
export const MAX_HOLD_TTL_SECONDS = 3600;

/**
 * Expire all active holds whose expires_at <= now inside an already-open
 * IMMEDIATE transaction, returning their seats to events.remaining_seats.
 */
export function expireLapsedHoldsInTx(db, now, eventId = null) {
  const expiredRows = eventId
    ? db
        .prepare(`
          UPDATE holds
          SET status = 'expired', updated_at = ?
          WHERE event_id = ? AND status = 'active' AND expires_at <= ?
          RETURNING event_id, quantity
        `)
        .all(now, eventId, now)
    : db
        .prepare(`
          UPDATE holds
          SET status = 'expired', updated_at = ?
          WHERE status = 'active' AND expires_at <= ?
          RETURNING event_id, quantity
        `)
        .all(now, now);

  if (expiredRows.length === 0) return 0;

  const seatsByEvent = new Map();
  let totalReleased = 0;
  for (const row of expiredRows) {
    totalReleased += row.quantity;
    seatsByEvent.set(row.event_id, (seatsByEvent.get(row.event_id) || 0) + row.quantity);
  }

  const restoreStmt = db.prepare(`
    UPDATE events
    SET remaining_seats = remaining_seats + ?
    WHERE id = ?
  `);

  for (const [evId, qty] of seatsByEvent.entries()) {
    restoreStmt.run(qty, evId);
  }

  return totalReleased;
}

/**
 * Sweep expired holds safely. Skips taking a write lock if nothing has expired.
 */
export function sweepExpiredHolds(db, now = Date.now(), eventId = null) {
  const pending = eventId
    ? db
        .prepare(
          `SELECT 1 FROM holds WHERE event_id = ? AND status = 'active' AND expires_at <= ? LIMIT 1`
        )
        .get(eventId, now)
    : db
        .prepare(`SELECT 1 FROM holds WHERE status = 'active' AND expires_at <= ? LIMIT 1`)
        .get(now);

  if (!pending) return 0;
  return withImmediateTx(db, () => expireLapsedHoldsInTx(db, now, eventId));
}

function getEventRowWithStats(db, eventId) {
  return db
    .prepare(`
      SELECT
        e.id,
        e.organizer_id,
        u.name AS organizer_name,
        e.name,
        e.venue,
        e.starts_at,
        e.description,
        e.capacity,
        e.remaining_seats,
        e.created_at,
        COALESCE((
          SELECT SUM(h.quantity) FROM holds h
          WHERE h.event_id = e.id AND h.status = 'active'
        ), 0) AS active_holds,
        COALESCE((
          SELECT SUM(b.quantity) FROM bookings b
          WHERE b.event_id = e.id AND b.status = 'confirmed'
        ), 0) AS confirmed_bookings
      FROM events e
      JOIN users u ON u.id = e.organizer_id
      WHERE e.id = ?
    `)
    .get(eventId);
}

function formatEvent(row) {
  if (!row) return null;
  const computedAvailable = row.capacity - row.active_holds - row.confirmed_bookings;
  return {
    id: row.id,
    organizerId: row.organizer_id,
    organizerName: row.organizer_name,
    name: row.name,
    venue: row.venue,
    startsAt: row.starts_at,
    description: row.description,
    capacity: row.capacity,
    remainingSeats: row.remaining_seats,
    available: row.remaining_seats,
    activeHolds: row.active_holds,
    confirmedBookings: row.confirmed_bookings,
    reconciled:
      row.remaining_seats === computedAvailable &&
      row.active_holds + row.confirmed_bookings <= row.capacity,
    createdAt: row.created_at,
  };
}

function formatHold(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventId: row.event_id,
    eventName: row.event_name ?? undefined,
    venue: row.venue ?? undefined,
    startsAt: row.starts_at ?? undefined,
    userId: row.user_id,
    quantity: row.quantity,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatBooking(row) {
  if (!row) return null;
  return {
    id: row.id,
    holdId: row.hold_id,
    eventId: row.event_id,
    eventName: row.event_name ?? undefined,
    venue: row.venue ?? undefined,
    startsAt: row.starts_at ?? undefined,
    userId: row.user_id,
    quantity: row.quantity,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createEvent(
  db,
  organizerId,
  { name, capacity, venue = '', startsAt = '', description = '' },
  now = Date.now()
) {
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 140) {
    throw new AppError(400, 'Event name is required (max 140 characters).', 'INVALID_EVENT_NAME');
  }

  const cap = Number(capacity);
  if (!Number.isInteger(cap) || cap < 1 || cap > 1_000_000) {
    throw new AppError(
      400,
      'Capacity must be a positive whole number between 1 and 1,000,000.',
      'INVALID_CAPACITY'
    );
  }

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO events (
      id, organizer_id, name, venue, starts_at, description, capacity, remaining_seats, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    organizerId,
    cleanName,
    String(venue || '').trim().slice(0, 140),
    String(startsAt || '').trim().slice(0, 64),
    String(description || '').trim().slice(0, 500),
    cap,
    cap,
    now
  );

  return formatEvent(getEventRowWithStats(db, id));
}

export function listEvents(db, now = Date.now()) {
  sweepExpiredHolds(db, now);
  const rows = db
    .prepare(`
      SELECT
        e.id,
        e.organizer_id,
        u.name AS organizer_name,
        e.name,
        e.venue,
        e.starts_at,
        e.description,
        e.capacity,
        e.remaining_seats,
        e.created_at,
        COALESCE((
          SELECT SUM(h.quantity) FROM holds h
          WHERE h.event_id = e.id AND h.status = 'active'
        ), 0) AS active_holds,
        COALESCE((
          SELECT SUM(b.quantity) FROM bookings b
          WHERE b.event_id = e.id AND b.status = 'confirmed'
        ), 0) AS confirmed_bookings
      FROM events e
      JOIN users u ON u.id = e.organizer_id
      ORDER BY e.created_at DESC
    `)
    .all();

  return rows.map(formatEvent);
}

export function getEvent(db, eventId, now = Date.now()) {
  sweepExpiredHolds(db, now, eventId);
  const row = getEventRowWithStats(db, eventId);
  if (!row) {
    throw new AppError(404, 'Event not found.', 'EVENT_NOT_FOUND');
  }
  return formatEvent(row);
}

export function reconcileEvent(db, eventId, now = Date.now()) {
  sweepExpiredHolds(db, now, eventId);
  const event = getEvent(db, eventId, now);
  const computedAvailable = event.capacity - event.activeHolds - event.confirmedBookings;
  return {
    eventId: event.id,
    capacity: event.capacity,
    remainingSeats: event.remainingSeats,
    activeHolds: event.activeHolds,
    confirmedBookings: event.confirmedBookings,
    computedAvailable,
    reconciled:
      event.remainingSeats === computedAvailable &&
      event.activeHolds + event.confirmedBookings <= event.capacity,
  };
}

/**
 * Place a short-lived hold on 1..N seats.
 * Enforces G1 inside SQLite BEGIN IMMEDIATE via:
 *   UPDATE events SET remaining_seats = remaining_seats - ? WHERE id = ? AND remaining_seats >= ?
 * plus the table CHECK(remaining_seats >= 0 AND remaining_seats <= capacity).
 */
export function placeHold(
  db,
  userId,
  { eventId, quantity, ttlSeconds = DEFAULT_HOLD_TTL_SECONDS },
  now = Date.now()
) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1) {
    throw new AppError(400, 'Seat quantity must be a positive integer.', 'INVALID_QUANTITY');
  }

  const ttl = Number(ttlSeconds ?? DEFAULT_HOLD_TTL_SECONDS);
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_HOLD_TTL_SECONDS) {
    throw new AppError(
      400,
      `Hold TTL must be an integer between 1 and ${MAX_HOLD_TTL_SECONDS} seconds.`,
      'INVALID_TTL'
    );
  }

  return withImmediateTx(db, () => {
    expireLapsedHoldsInTx(db, now, eventId);

    const updated = db
      .prepare(`
        UPDATE events
        SET remaining_seats = remaining_seats - ?
        WHERE id = ? AND remaining_seats >= ?
        RETURNING id
      `)
      .get(qty, eventId, qty);

    if (!updated) {
      const existing = db
        .prepare('SELECT id, capacity, remaining_seats FROM events WHERE id = ?')
        .get(eventId);
      if (!existing) {
        throw new AppError(404, 'Event not found.', 'EVENT_NOT_FOUND');
      }
      if (qty > existing.capacity) {
        throw new AppError(
          409,
          `Requested ${qty} seats exceeds event capacity of ${existing.capacity}.`,
          'EXCEEDS_CAPACITY'
        );
      }
      throw new AppError(
        409,
        `Not enough seats available (${existing.remaining_seats} remaining, ${qty} requested).`,
        'INSUFFICIENT_SEATS'
      );
    }

    const holdId = crypto.randomUUID();
    const expiresAt = now + ttl * 1000;

    const holdRow = db
      .prepare(`
        INSERT INTO holds (
          id, event_id, user_id, quantity, status, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
        RETURNING *
      `)
      .get(holdId, eventId, userId, qty, expiresAt, now, now);

    const event = formatEvent(getEventRowWithStats(db, eventId));
    return {
      hold: formatHold({
        ...holdRow,
        event_name: event.name,
        venue: event.venue,
        starts_at: event.startsAt,
      }),
      event,
    };
  });
}

/**
 * Confirm an active hold into a booking idempotently (G2, G3, G4, G5).
 */
export function confirmHold(db, userId, { holdId, idempotencyKey }, now = Date.now()) {
  const key = String(idempotencyKey || '').trim();
  if (!key || key.length > 200) {
    throw new AppError(
      400,
      'An Idempotency-Key header (or idempotencyKey field) is required to confirm a hold.',
      'MISSING_IDEMPOTENCY_KEY'
    );
  }

  const outcome = withImmediateTx(db, () => {
    const hold = db.prepare('SELECT * FROM holds WHERE id = ?').get(holdId);
    if (!hold) {
      throw new AppError(404, 'Hold not found.', 'HOLD_NOT_FOUND');
    }

    // G4: Owners only (enforced server-side before returning any booking/idempotency data)
    if (hold.user_id !== userId) {
      throw new AppError(403, 'Forbidden: you do not own this hold.', 'FORBIDDEN');
    }

    // G3: Idempotency replay check scoped to (user_id, key)
    const existingKey = db
      .prepare('SELECT hold_id, status_code, response_json FROM idempotency_keys WHERE user_id = ? AND key = ?')
      .get(userId, key);

    if (existingKey) {
      if (existingKey.hold_id !== holdId) {
        throw new AppError(
          409,
          'Idempotency key was already used for a different hold.',
          'IDEMPOTENCY_KEY_CONFLICT'
        );
      }
      return {
        statusCode: existingKey.status_code,
        body: JSON.parse(existingKey.response_json),
        replayed: true,
      };
    }

    // G2: If TTL lapsed, transition hold to expired, restore seats, and commit the release
    if (hold.status === 'active' && hold.expires_at <= now) {
      const expired = db
        .prepare(`
          UPDATE holds
          SET status = 'expired', updated_at = ?
          WHERE id = ? AND status = 'active'
          RETURNING quantity, event_id
        `)
        .get(now, holdId);

      if (expired) {
        db.prepare('UPDATE events SET remaining_seats = remaining_seats + ? WHERE id = ?').run(
          expired.quantity,
          expired.event_id
        );
      }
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

    const confirmedHold = db
      .prepare(`
        UPDATE holds
        SET status = 'confirmed', updated_at = ?
        WHERE id = ? AND user_id = ? AND status = 'active' AND expires_at > ?
        RETURNING *
      `)
      .get(now, holdId, userId, now);

    if (!confirmedHold) {
      throw new AppError(409, 'Hold is no longer active.', 'HOLD_NOT_ACTIVE');
    }

    const bookingId = crypto.randomUUID();
    const bookingRow = db
      .prepare(`
        INSERT INTO bookings (
          id, hold_id, event_id, user_id, quantity, status, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)
        RETURNING *
      `)
      .get(bookingId, holdId, hold.event_id, userId, hold.quantity, key, now, now);

    const event = formatEvent(getEventRowWithStats(db, hold.event_id));
    const responseBody = {
      booking: formatBooking({
        ...bookingRow,
        event_name: event.name,
        venue: event.venue,
        starts_at: event.startsAt,
      }),
      hold: formatHold({
        ...confirmedHold,
        event_name: event.name,
        venue: event.venue,
        starts_at: event.startsAt,
      }),
      event,
    };

    db.prepare(`
      INSERT INTO idempotency_keys (user_id, key, hold_id, status_code, response_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, key, holdId, 201, JSON.stringify(responseBody), now);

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

  return outcome;
}

/**
 * Cancel an active hold and return its seats to inventory (G4, G5).
 */
export function cancelHold(db, userId, holdId, now = Date.now()) {
  const outcome = withImmediateTx(db, () => {
    const hold = db.prepare('SELECT * FROM holds WHERE id = ?').get(holdId);
    if (!hold) {
      throw new AppError(404, 'Hold not found.', 'HOLD_NOT_FOUND');
    }

    if (hold.user_id !== userId) {
      throw new AppError(403, 'Forbidden: you do not own this hold.', 'FORBIDDEN');
    }

    if (hold.status === 'active' && hold.expires_at <= now) {
      const expired = db
        .prepare(`
          UPDATE holds
          SET status = 'expired', updated_at = ?
          WHERE id = ? AND status = 'active'
          RETURNING quantity, event_id
        `)
        .get(now, holdId);

      if (expired) {
        db.prepare('UPDATE events SET remaining_seats = remaining_seats + ? WHERE id = ?').run(
          expired.quantity,
          expired.event_id
        );
      }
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
      const updated = db
        .prepare(`
          UPDATE holds
          SET status = 'cancelled', updated_at = ?
          WHERE id = ? AND user_id = ? AND status = 'active'
          RETURNING *
        `)
        .get(now, holdId, userId);

      if (updated) {
        db.prepare('UPDATE events SET remaining_seats = remaining_seats + ? WHERE id = ?').run(
          updated.quantity,
          updated.event_id
        );
        finalHold = updated;
      }
    }

    const event = formatEvent(getEventRowWithStats(db, hold.event_id));
    return {
      hold: formatHold({
        ...finalHold,
        event_name: event.name,
        venue: event.venue,
        starts_at: event.startsAt,
      }),
      event,
    };
  });

  if (outcome?.expiredCommit) {
    throw new AppError(
      409,
      'Hold has already expired and its seats were returned to inventory.',
      'HOLD_EXPIRED'
    );
  }

  return outcome;
}

/**
 * Cancel a confirmed booking and return its seats to inventory (G4, G5).
 */
export function cancelBooking(db, userId, bookingId, now = Date.now()) {
  return withImmediateTx(db, () => {
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      throw new AppError(404, 'Booking not found.', 'BOOKING_NOT_FOUND');
    }

    if (booking.user_id !== userId) {
      throw new AppError(403, 'Forbidden: you do not own this booking.', 'FORBIDDEN');
    }

    let finalBooking = booking;
    if (booking.status === 'confirmed') {
      const updated = db
        .prepare(`
          UPDATE bookings
          SET status = 'cancelled', updated_at = ?
          WHERE id = ? AND user_id = ? AND status = 'confirmed'
          RETURNING *
        `)
        .get(now, bookingId, userId);

      if (updated) {
        db.prepare('UPDATE events SET remaining_seats = remaining_seats + ? WHERE id = ?').run(
          updated.quantity,
          updated.event_id
        );
        finalBooking = updated;
      }
    }

    const event = formatEvent(getEventRowWithStats(db, booking.event_id));
    return {
      booking: formatBooking({
        ...finalBooking,
        event_name: event.name,
        venue: event.venue,
        starts_at: event.startsAt,
      }),
      event,
    };
  });
}

export function listUserBookingsAndHolds(db, userId, now = Date.now()) {
  sweepExpiredHolds(db, now);

  const holdRows = db
    .prepare(`
      SELECT h.*, e.name AS event_name, e.venue, e.starts_at
      FROM holds h
      JOIN events e ON e.id = h.event_id
      WHERE h.user_id = ?
      ORDER BY h.created_at DESC
    `)
    .all(userId);

  const bookingRows = db
    .prepare(`
      SELECT b.*, e.name AS event_name, e.venue, e.starts_at
      FROM bookings b
      JOIN events e ON e.id = b.event_id
      WHERE b.user_id = ?
      ORDER BY b.created_at DESC
    `)
    .all(userId);

  return {
    holds: holdRows.map(formatHold),
    bookings: bookingRows.map(formatBooking),
  };
}
