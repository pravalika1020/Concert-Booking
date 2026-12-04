import { runInTx } from '../db/prisma.js';

/**
 * Expire all active holds where PostgreSQL NOW() >= expires_at inside an
 * existing transaction. Uses FOR UPDATE SKIP LOCKED so concurrent expiry
 * workers never double-process the same hold.
 */
export async function expireLapsedHoldsInTx(tx, concertId = null) {
  const expired = await tx.$queryRaw`
    WITH lapsed AS (
      SELECT id
      FROM holds
      WHERE status = 'active'
        AND expires_at <= NOW()
        AND (${concertId}::uuid IS NULL OR concert_id = ${concertId}::uuid)
      ORDER BY id ASC
      FOR UPDATE SKIP LOCKED
    ),
    updated_holds AS (
      UPDATE holds
      SET status = 'expired', updated_at = NOW()
      FROM lapsed
      WHERE holds.id = lapsed.id
      RETURNING holds.id, holds.concert_id
    ),
    released_seats AS (
      UPDATE hold_seats
      SET is_active = false
      FROM updated_holds
      WHERE hold_seats.hold_id = updated_holds.id
        AND hold_seats.is_active = true
      RETURNING hold_seats.seat_id
    )
    SELECT id, concert_id FROM updated_holds
  `;

  return expired;
}

/**
 * Sweep expired holds across all concerts (or one concert) safely.
 */
export async function sweepExpiredHolds(prisma, concertId = null) {
  const pending = await prisma.$queryRaw`
    SELECT 1
    FROM holds
    WHERE status = 'active'
      AND expires_at <= NOW()
      AND (${concertId}::uuid IS NULL OR concert_id = ${concertId}::uuid)
    LIMIT 1
  `;
  if (!pending || pending.length === 0) return [];

  return runInTx(prisma, (tx) => expireLapsedHoldsInTx(tx, concertId));
}
