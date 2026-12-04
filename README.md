# ConcertBooking

A full-stack, limited-capacity concert booking and reservation management system built with **React + Vite**, **Express.js**, **Zod**, **JWT + bcryptjs**, **SQLite (`node:sqlite`)** (with a PostgreSQL/Neon schema & pool helper), and **Vitest + Supertest**.

## Features

- **Accounts & RBAC:** Sign up as an `attendee` or `organizer`, log in, and log out with `bcryptjs` password hashing, signed **JWT** tokens (`HttpOnly` cookies + `Bearer` header), and server-side token revocation on logout.
- **Organiser Event Management:** Organizers can create, edit (including capacity adjustments guarded against allocated seats), and delete events (`POST / PATCH / DELETE /api/events`).
- **Live Seat Availability (SSE):** Signed-in users receive real-time seat updates via **Server-Sent Events (`GET /api/events/stream`)** plus fallback sync.
- **Short-Lived Holds (120s TTL):** Reserve `1..N` seats with a live `MM:SS` countdown timer.
- **Idempotent Confirmation:** Confirm holds using an `Idempotency-Key`; sequential and concurrent retries return the exact stored booking.
- **Cancel & Auto-Expire:** Cancelling an active hold or confirmed booking—or letting a hold's TTL lapse—returns seats to inventory.
- **My Bookings & Audit Trail:** View and manage only the signed-in user's holds and bookings, plus inspect event reconciliation (`GET /api/events/:id/reconcile`) and audit logs (`GET /api/events/:id/audit`).

## Guarantees (G1–G5)

| Guarantee | How It Is Enforced |
| :--- | :--- |
| **G1 — No oversell, ever** | All writes run inside SQLite `BEGIN IMMEDIATE` transactions (`src/db.js`). Holds decrement seats via `UPDATE events SET remaining_seats = remaining_seats - ? WHERE id = ? AND remaining_seats >= ? RETURNING id` backed by `CHECK (remaining_seats >= 0 AND remaining_seats <= capacity)`. |
| **G2 — Self-releasing holds** | Holds store `expires_at`. Both a 1-second background sweeper (`src/server.js`) and lazy expiry checks (`expireLapsedHoldsInTx` / `sweepExpiredHolds`) mark lapsed holds `expired` and restore seats. |
| **G3 — Idempotent confirm** | Confirmations persist responses in `idempotency_keys` (`PRIMARY KEY (user_id, key)`) alongside `UNIQUE(hold_id)` and `UNIQUE(user_id, idempotency_key)` on `bookings`. Retries replay the stored `201` response with `Idempotent-Replayed: true`. |
| **G4 — Owners only** | Confirm and cancel endpoints check `record.user_id === user.id` server-side (`403 Forbidden`). `/api/me/bookings` returns only the signed-in user's records. |
| **G5 — Exact reconciliation** | Every hold, confirm, expiry, and conditional cancel updates `events.remaining_seats` atomically in the same transaction so `available = capacity - active_holds - confirmed_bookings` holds at every moment. |

## Prerequisites & Running Locally

- **Node.js `>= 22.5.0`** (tested on `v24.18.0`)

```powershell
npm install
npm test      # Runs Vitest + Supertest suite (9 tests)
npm run build # Builds React + Vite frontend into dist/
npm start     # Builds frontend (prestart) and starts Express server at http://127.0.0.1:3000
```

Open **http://127.0.0.1:3000** in your browser. You can register an `attendee` or `organizer` account, or click **Fill demo organizer (`organizer@concertbooking.live`)** (password: `password123`).

### Environment Variables

See `.env.example` for `PORT`, `HOST`, `DB_PATH`, `DATABASE_URL`, `JWT_SECRET`, `AUTH_RATE_LIMIT_MAX`, and `SEED_DEMO`.

### Docker

```powershell
docker compose up --build
```

## Project Structure

```text
c:\Concert-Booking\
├── client/                  # React + Vite frontend source
│   ├── index.html
│   └── src/
│       ├── App.jsx
│       ├── api.js
│       ├── main.jsx
│       └── styles.css
├── src/
│   ├── auth.js              # bcryptjs + JWT + jti session revocation + requireAuth / requireRole
│   ├── bookingService.js    # Transactional holds, confirms, cancels, sweeper, audit logs, reconciliation
│   ├── db.js                # SQLite schema, migrations, CHECK/UNIQUE constraints, BEGIN IMMEDIATE helper
│   ├── pgClient.js          # PostgreSQL / Neon pool helper
│   ├── server.js            # Express 5 API, rate limiter, security headers, SSE stream, static dist/
│   └── validation.js        # Zod input schemas
├── migrations/
│   └── 001_postgres_neon.sql
├── tests/
│   └── api.test.js          # Vitest + Supertest suite covering auth, RBAC, Zod, rate limit, SSE, G1-G5
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── vite.config.js
└── vitest.config.js
```
