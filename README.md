# Concert-Booking

A limited-capacity concert booking backend and web application built with Node.js and SQLite (`node:sqlite`), engineered to enforce strict seat inventory guarantees under concurrent load.

## Features

- **Accounts:** Sign up, log in, and log out with `scrypt` password hashing (`crypto.timingSafeEqual`) and database-backed sessions (`HttpOnly` cookies + `Bearer` token support).
- **Create Events:** Organizers can publish events with a name, fixed seat capacity, and optional venue, date/time, and description.
- **Browse Live Availability:** Signed-in users can view all events with real-time `available`, `activeHolds`, `confirmedBookings`, and `capacity` counts.
- **Short-Lived Holds:** Reserve `1..N` seats with a visible TTL countdown timer (defaults to `120` seconds / 2 minutes).
- **Idempotent Confirmation:** Confirm active holds using an `Idempotency-Key` header (or `idempotencyKey` body field); retries return the exact original booking without creating duplicates.
- **Cancel & Auto-Expire:** Cancelling an active hold or confirmed booking—or letting a hold's TTL expire—returns those seats to inventory.
- **My Bookings:** View and manage only the signed-in user's own active holds, confirmed bookings, and expired/cancelled history.

## Guarantees (G1–G5)

| Guarantee | How It Is Enforced |
| :--- | :--- |
| **G1 — No oversell, ever** | All writes run inside SQLite `BEGIN IMMEDIATE` transactions (`src/db.js`). Holds decrement seats via an atomic conditional update (`UPDATE events SET remaining_seats = remaining_seats - ? WHERE id = ? AND remaining_seats >= ? RETURNING id`) backed by `CHECK (remaining_seats >= 0 AND remaining_seats <= capacity)`. |
| **G2 — Self-releasing holds** | Holds store an `expires_at` timestamp. Both a 1-second background sweeper (`src/server.js`) and lazy expiry checks inside reads/writes (`expireLapsedHoldsInTx` / `sweepExpiredHolds` in `src/bookingService.js`) transition lapsed holds to `expired` and restore `remaining_seats`. |
| **G3 — Idempotent confirm** | Confirmations persist outcomes in `idempotency_keys` (`PRIMARY KEY (user_id, key)`) alongside `UNIQUE(hold_id)` and `UNIQUE(user_id, idempotency_key)` on `bookings`. Sequential and concurrent retries replay the original `201` response with `Idempotent-Replayed: true`. |
| **G4 — Owners only** | Confirm and cancel endpoints check `record.user_id === user.id` server-side and reject cross-user requests with `403 Forbidden`. `/api/me/bookings` returns only records owned by the authenticated user. |
| **G5 — Exact reconciliation** | Every hold, confirm, expiry, and conditional cancel updates `events.remaining_seats` atomically in the same transaction so `available = capacity - active_holds - confirmed_bookings` always holds (inspectable via `GET /api/events/:id/reconcile`). |

## Prerequisites & Running Locally

- **Node.js `>= 22.5.0`** (tested on `v24.18.0`; uses built-in `node:sqlite` and `node:test`, so **no `npm install` is needed**).

```powershell
# Run the automated guarantee test suite (G1-G5 + auth)
npm test

# Start the web server (default: http://127.0.0.1:3000)
npm start
```

Open **http://127.0.0.1:3000** in your browser. You can register a new account or click **Fill demo account (`organizer@stagepass.live`)** (password: `password123`) to explore the 4 seeded concerts.

### Environment Variables

- `PORT` — HTTP port (default: `3000`)
- `HOST` — Bind host (default: `127.0.0.1`)
- `DB_PATH` — SQLite database path (default: `data/concert-booking.sqlite`)
- `SEED_DEMO` — Set to `0` to disable seeding demo concerts on an empty database

## API Endpoints

| Method & Path | Auth | Description |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Health check (`{ ok, now }`) |
| `POST /api/auth/signup` | Public | Create user account (`email`, `name`, `password`) |
| `POST /api/auth/login` | Public | Log in (`email`, `password`) |
| `POST /api/auth/logout` | Public | Clear active session |
| `GET /api/auth/me` | Required | Get current signed-in user |
| `GET /api/events` | Required | List events with live availability |
| `POST /api/events` | Required | Create a fixed-capacity event |
| `GET /api/events/:id` | Required | Get single event details & availability |
| `GET /api/events/:id/reconcile` | Required | Verify `available = capacity - activeHolds - confirmedBookings` |
| `POST /api/events/:id/holds` | Required | Place a timed hold (`quantity`, optional `ttlSeconds`) |
| `POST /api/holds` | Required | Alternate hold creation (`eventId`, `quantity`, `ttlSeconds`) |
| `POST /api/holds/:id/confirm` | Owner | Confirm hold idempotently (`Idempotency-Key` header or `idempotencyKey`) |
| `POST /api/holds/:id/cancel` | Owner | Cancel an active hold and return seats (`DELETE /api/holds/:id` also supported) |
| `GET /api/me/bookings` | Required | List signed-in user's holds and bookings (`GET /api/bookings` alias) |
| `POST /api/bookings/:id/cancel` | Owner | Cancel a confirmed booking and return seats (`DELETE /api/bookings/:id` also supported) |

## Project Structure

```text
c:\Concert-Booking\
├── package.json
├── README.md
├── src/
│   ├── auth.js              # Password hashing, session management, auth errors
│   ├── bookingService.js    # Transactional holds, confirms, cancels, sweeper, reconciliation
│   ├── db.js                # SQLite schema, CHECK/UNIQUE constraints, BEGIN IMMEDIATE helper
│   └── server.js            # HTTP API router, static UI server, demo seeder, background sweeper
├── public/
│   ├── index.html           # Web UI markup
│   ├── styles.css           # Dark-mode box office styling
│   └── app.js               # Client state, live polling, countdowns, idempotency key persistence
├── tests/
│   └── guarantees.test.js   # Automated test suite for auth and guarantees G1-G5
├── ConcertBooking Report.pdf
├── ConcertBooking Project.pdf
└── ConcertBooking Prompts.pdf
```
