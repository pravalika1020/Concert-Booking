# ConcertBooking — Evaluation & Interview Preparation Guide

This guide explains every core engineering concept in **ConcertBooking** (*Book Your Seat. Experience the Moment.*) clearly so you can defend every architectural, PostgreSQL, security, and testing decision during the **Snovasys Round 2 Technical Challenge**.

---

## 1. Complete Architecture (In Simple Words)

ConcertBooking has three layers:
1. **Frontend (`client/` -> React + Vite + Tailwind CSS):** Renders the storefront, interactive numbered seat map (`A1`, `A2`, ...), 2-minute countdown timer (calibrated to `serverTime`), My Bookings, and Organiser Dashboard. It never makes authoritative availability or expiry decisions—it only displays what the server returns and subscribes to live Server-Sent Events (`/api/events/stream`).
2. **Backend (`src/` -> Express 5 + Zod + JWT + bcryptjs):** Validates incoming payloads with Zod (`src/validation/schemas.js`), authenticates users via JWT (`src/middleware/auth.js` with `revoked_tokens` server-side logout invalidation), enforces role/ownership rules, and runs a 5-second background hold-expiry worker (`src/services/expiryWorker.js`).
3. **Database (Neon PostgreSQL 18 + Prisma + Raw SQL locks):** Stores `users`, `concerts`, `seats`, `holds`, `hold_seats`, `bookings`, `booking_seats`, `idempotency_records`, and `revoked_tokens`. All seat locking, expiration timestamps (`NOW()`), and uniqueness guarantees live here.

---

## 2. PostgreSQL Transactions

A **database transaction** (`BEGIN ... COMMIT / ROLLBACK` via `prisma.$transaction`) groups multiple SQL statements into one all-or-nothing unit:
- If user Alice requests seats `[A1, A2]`, and `A1` is free while `A2` is already held, the `throw` inside `$transaction` triggers `ROLLBACK` so `A1` is **never** half-reserved.
- Used in `placeHold`, `confirmHold`, `cancelHold`, `cancelBooking`, `createConcert`, and `expireLapsedHoldsInTx`.

---

## 3. Row-Level Locking (`FOR SHARE`, `FOR UPDATE`, `SKIP LOCKED`)

PostgreSQL lets transactions lock specific rows instead of locking entire tables:
- **`FOR SHARE` on `concerts`:** Prevents the concert from being deleted mid-booking while letting multiple users book *different* seats simultaneously.
- **`ORDER BY id ASC FOR UPDATE` on `seats`:** When a user selects specific seats (`[A2, A1]`), we sort their UUIDs deterministically before locking. If User 1 wants `[A1, A2]` and User 2 wants `[A2, A1]`, both try to lock `A1` first—preventing deadlocks!
- **`FOR UPDATE OF s SKIP LOCKED` (quantity auto-pick):** When 100 buyers ask for "any 1 seat" concurrently, each transaction skips seats currently locked by other active transactions and grabs the next free seat in parallel without timing out behind a queue.
- **`FOR UPDATE SKIP LOCKED` on expiry workers:** Multiple background workers can sweep expired holds safely without double-processing the same hold row.

---

## 4. How Overselling Is Prevented (G1)

Three layers of defense work together inside PostgreSQL:
1. **Deterministic Row Locks:** `SELECT ... FROM seats ... FOR UPDATE` forces competing transactions for the same seat to serialize.
2. **In-Transaction Availability Check:** Inside the transaction after locking, we check that no active `hold_seats` (`status = 'active' AND expires_at > NOW()`) or active `booking_seats` (`status = 'confirmed'`) reference those seats.
3. **Partial Unique Indexes (`uq_active_hold_seat`, `uq_active_booking_seat`):**
   ```sql
   CREATE UNIQUE INDEX uq_active_hold_seat ON hold_seats(seat_id) WHERE is_active = true;
   CREATE UNIQUE INDEX uq_active_booking_seat ON booking_seats(seat_id) WHERE is_active = true;
   ```
   Even if raw SQL attempted to insert two active holds for seat `A1`, PostgreSQL rejects the second insert (`23505`).

---

## 5. Hold Expiration (G2)

- When a hold is created, PostgreSQL computes `expires_at = NOW() + (120 * INTERVAL '1 second')`. The **database clock (`NOW()`)**—not the browser or Node.js clock—is authoritative.
- **Lazy Expiry:** Every read (`listConcerts`, `getConcertAvailability`, `reconcileConcert`) and every write (`placeHold`, `confirmHold`, `cancelHold`) expires lapsed holds (`expires_at <= NOW()`).
- **Commit-Before-Error Pattern:** If `confirmHold` discovers the hold has expired (`expires_at <= NOW()`), it marks `holds.status = 'expired'`, sets `hold_seats.is_active = false`, **commits** that cleanup (`{ expiredCommit: true }`), and then returns `409 HOLD_EXPIRED`.
- **Background Worker:** Runs every 5 seconds with `FOR UPDATE SKIP LOCKED` and broadcasts SSE updates when seats are released.

---

## 6. Idempotency (G3)

- When confirming a hold (`POST /api/holds/:id/confirm`), the client sends an `Idempotency-Key` header.
- Inside the transaction, we lock the `holds` row `FOR UPDATE` (serializing concurrent retries on the same hold!) and look up `idempotency_records` by `UNIQUE(user_id, idempotency_key)`:
  - **Same key + same `hold_id` + same `request_hash`:** Returns the stored `201` response with header `Idempotent-Replayed: true`. Never creates a second booking.
  - **Same key + different `hold_id` or payload:** Returns `409 IDEMPOTENCY_KEY_CONFLICT`.
  - **Different key on an already-confirmed hold:** `holds.status === 'confirmed'` and `bookings.hold_id` is `UNIQUE`, so it returns `409 HOLD_ALREADY_CONFIRMED`.

---

## 7. Ownership & Authorization (G4)

- Every protected endpoint extracts the JWT (`Authorization: Bearer` or `HttpOnly` cookie `cb_token`), verifies its signature, rejects tokens whose `jti` appears in `revoked_tokens` (persisted on `POST /api/auth/logout`), and queries `users` by `payload.sub`. Any `userId` sent in `req.body` is ignored.
- Organiser routes (`POST/PUT/DELETE /api/events`, `GET /api/events/organizer/summary`) require `req.user.role === 'organizer'`, and `PUT` / `DELETE` verify `concert.organizerId === req.user.id` (`DELETE` also rejects `409` if active holds or confirmed bookings exist).
- `getHoldById`, `cancelHold`, `confirmHold`, `getBookingById`, and `cancelBooking` verify `record.userId === req.user.id` and return `403 Forbidden` otherwise.

---

## 8. Inventory Reconciliation (G5)

- We never store a duplicate `remaining_seats` counter that could drift out of sync with `hold_seats` / `booking_seats`.
- Availability is always derived directly from actual seat allocation records:
  $$\text{availableSeats} = \text{totalCapacity} - \text{activeHeldSeats} - \text{confirmedBookedSeats}$$
- `GET /api/events/:id/reconcile` runs an independent SQL audit verifying `seatRows === totalCapacity`, `doubleAllocatedSeats === 0`, and `availableSeats >= 0`.

---

## 9. Likely Evaluator Questions & Concise Answers

**Q1: Why didn't you store a `status` column directly on the `seats` table?**  
*Answer:* Storing `seats.status` alongside `hold_seats` and `booking_seats` creates two sources of truth that can drift if one update is missed. Keeping seat allocations in `hold_seats` and `booking_seats` with partial unique indexes (`WHERE is_active = true`) guarantees a single source of truth.

**Q2: What happens if 100 users hit "Hold" at the exact same millisecond on a 10-seat concert?**  
*Answer:* For quantity auto-pick, `FOR UPDATE OF s SKIP LOCKED` lets concurrent transactions claim distinct free seats in parallel without piling up on one concert lock. Once all 10 seats are held, the remaining 90 requests immediately receive `409 INSUFFICIENT_SEATS`. (We caught and fixed an earlier `P2028` timeout caused by `FOR UPDATE` on the parent concert row during our 100-request Neon test!)

**Q3: What if the frontend countdown hits `00:00` slightly early or late due to client clock skew?**  
*Answer:* The browser timer is purely visual. Every expiry check (`expires_at <= NOW()`) runs inside PostgreSQL using the database server's clock. Even if a user hacks their browser clock or sends a confirm request after expiry, PostgreSQL rejects it with `409 HOLD_EXPIRED`.

**Q4: How do you prevent deadlocks when two users select `[A1, A2]` and `[A2, A1]`?**  
*Answer:* Both transactions sort and lock the requested `seats` rows in deterministic ascending `id` order (`ORDER BY id ASC FOR UPDATE`). Because locks are always acquired in the same global order, circular wait (deadlock) is impossible.

**Q5: How does idempotency work if two identical confirm requests arrive at the exact same instant?**  
*Answer:* Both lock the `holds` row (`SELECT ... FROM holds WHERE id = $1 FOR UPDATE`) at the start of the transaction. Request 1 wins the lock, creates the booking and `idempotency_records` row, and commits. Request 2 then acquires the lock, finds the matching `(user_id, idempotency_key)` record, and replays the exact stored `201` response.

**Q6: How would you debug a live issue where seats look "stuck" after a hold expired?**  
*Answer:* First call `GET /api/events/:id/reconcile` and `GET /api/events/:id/availability` to see if `activeHeldSeats` includes rows where `expires_at <= NOW()`. Next check `holds` with `status = 'active' AND expires_at <= NOW()` in PostgreSQL (`neon` / Prisma Studio) to see if the background `expiryWorker` interval is stopped or failing, and inspect `hold_seats.is_active` for orphaned flags.
