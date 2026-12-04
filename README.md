# ConcertBooking

**Book Your Seat. Experience the Moment.**

**ConcertBooking** (*Concert Booking and Reservation Management System*) is a full-stack concert ticket reservation system designed to provide secure numbered-seat allocation, reliable hold management, and idempotent booking confirmation. It allows attendees to explore concerts, select individual numbered seats (`A1`, `A2`, `B1`, ...), temporarily hold reservations for 120 seconds, and confirm bookings cleanly, while organisers create, manage, and reconcile limited-capacity events.

---

## Features

- **Accounts & RBAC:** Register (`attendee` or `organizer`), log in, and log out with `bcryptjs` password hashing, signed JWTs (`HttpOnly` cookie `cb_token` + `Bearer` token), and server-side token revocation (`revoked_tokens`) on logout.
- **Homepage & Concert Discovery:** Featured hero concert, search by concert/artist/venue/city, filter by category and location, and sort by date, price, or availability.
- **Interactive Visual Seat Map:** Stage indicator, front-row vs. standard pricing legend, numbered rows (`A1`, `A2`, ...), accessible color + icon + text states (Available, Selected, Temporarily Held, Booked), live `concertId`-filtered SSE updates, 20-seat hold cap indicator, and real-time total price calculation.
- **120-Second Protected Hold & Checkout:** Real backend hold creation with authoritative PostgreSQL expiration (`expires_at`), `serverTime`-calibrated live `MM:SS` countdown, confirm/cancel actions, and graceful expiry recovery.
- **Idempotent Booking Confirmation & Reference:** Unique `CB-XXXXXXXX` booking references and duplicate-proof retries.
- **My Bookings:** Separate views for Active Holds, Upcoming Bookings, and Previous/Cancelled History.
- **Organiser Dashboard:** Create, edit, and safely delete concerts (blocked with `409` if active holds or confirmed bookings exist), inspect capacity vs. booked/held/available seats, view confirmed revenue, and run live database reconciliation.

---

## Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, Vite 8, Tailwind CSS 3, React Router, Lucide Icons |
| **Backend** | Node.js (v24+), Express 5, Helmet, CORS, Express Rate Limit |
| **Database & ORM** | PostgreSQL 18 (Neon), Prisma 6 (`@prisma/client`), raw SQL row-level locking |
| **Auth & Validation** | JWT (`jsonwebtoken`), `bcryptjs`, Zod |
| **Testing** | Vitest 5, Supertest 7 (against isolated Neon PostgreSQL `test` branch) |

---

## Architecture

```mermaid
flowchart LR
    UI["ConcertBooking React + Vite + Tailwind SPA (client/ -> dist/)"] -->|"HTTPS/JSON + Cookie/Bearer + SSE"| API["Express 5 API + Helmet + Rate Limit + Zod (src/app.js)"]
    API -->|"JWT (jti) + bcryptjs + RBAC"| AUTH["Auth Middleware & Service (src/middleware/auth.js, src/services/authService.js)"]
    API -->|"Row Locks + Transactions"| SVC["Hold, Booking, Concert & Expiry Services (src/services/*)"]
    AUTH -->|"users, revoked_tokens"| DB["Neon PostgreSQL 18 via Prisma + Raw SQL"]
    SVC -->|"concerts, seats, holds, hold_seats, bookings, booking_seats, idempotency_records"| DB
```

---

## Database Schema

Defined in `prisma/schema.prisma`, `prisma/migrations/20261204095554_init/migration.sql`, and `prisma/migrations/20261204132326_add_revoked_tokens/migration.sql`:

1. **`users`** — `id`, `email (UNIQUE)`, `name`, `role (attendee | organizer)`, `password_hash`, timestamps.
2. **`concerts`** — `id`, `organizer_id (FK)`, `name`, `artist`, `category`, `venue`, `location`, `poster_url`, `description`, `starts_at`, `ticket_price_cents (CHECK >= 0)`, `total_capacity (CHECK > 0)`.
3. **`seats`** — `id`, `concert_id (FK)`, `row_label`, `seat_number (CHECK > 0)`, `seat_code`, `price_cents (CHECK >= 0)`, `UNIQUE(concert_id, seat_code)`.
4. **`holds`** — `id`, `concert_id (FK)`, `user_id (FK)`, `status (active | confirmed | cancelled | expired)`, `total_price_cents`, `expires_at`.
5. **`hold_seats`** — `id`, `hold_id (FK)`, `seat_id (FK)`, `is_active`, `UNIQUE(hold_id, seat_id)`, partial unique index `uq_active_hold_seat ON hold_seats(seat_id) WHERE is_active = true`.
6. **`bookings`** — `id`, `booking_ref (UNIQUE)`, `hold_id (UNIQUE FK)`, `concert_id (FK)`, `user_id (FK)`, `status (confirmed | cancelled)`, `total_price_cents`.
7. **`booking_seats`** — `id`, `booking_id (FK)`, `seat_id (FK)`, `price_cents`, `is_active`, `UNIQUE(booking_id, seat_id)`, partial unique index `uq_active_booking_seat ON booking_seats(seat_id) WHERE is_active = true`.
8. **`idempotency_records`** — `id`, `user_id (FK)`, `idempotency_key`, `request_hash`, `hold_id (FK)`, `booking_id (FK)`, `status_code`, `response_json`, `UNIQUE(user_id, idempotency_key)`.
9. **`revoked_tokens`** — `jti (PK)`, `expires_at`, `created_at` (tracks invalidated JWT IDs on logout).

---

## Guarantees & Strategies

- **Concurrency Control (G1):** `placeHold` acquires `FOR SHARE` on `concerts` and locks requested `seats` rows in ascending `id` order (`FOR UPDATE`) — or uses `FOR UPDATE OF s SKIP LOCKED` for quantity auto-pick — inside a Prisma interactive transaction, backed by PostgreSQL partial unique indexes `uq_active_hold_seat` and `uq_active_booking_seat`.
- **Hold Expiration (G2):** Holds store `expires_at = NOW() + INTERVAL '120 seconds'` using PostgreSQL's clock. Both lazy expiry inside reads/writes and a 5-second background worker (`FOR UPDATE SKIP LOCKED`) release lapsed holds atomically. If a hold expires before confirmation/cancellation, expiry is committed first and `409 HOLD_EXPIRED` is returned.
- **Idempotency (G3):** `POST /api/holds/:id/confirm` locks the `holds` row `FOR UPDATE`, verifies ownership, checks `idempotency_records` by `(user_id, idempotency_key)` and `request_hash`, replays the stored `201` booking on matching retries, and rejects conflicting payloads or duplicate keys with `409`.
- **Security (G4):** Passwords hashed with `bcryptjs` (cost 10), JWT verified on every request against live PostgreSQL `users` rows and `revoked_tokens` (`jti`), `requireRole('organizer')` enforced on event creation/editing/deletion/summary, Helmet headers, strict CORS, Zod validation, and auth rate limiting (`429`).
- **Inventory Reconciliation (G5):** Availability is computed directly from `seats`, active `hold_seats`, and active `booking_seats` (`available = totalCapacity - activeHeldSeats - confirmedBookedSeats`). `GET /api/events/:id/reconcile` verifies `doubleAllocatedSeats === 0` and exact counts.

### G1–G5 Implementation & Verification Evidence

| Guarantee | Database & Code Enforcement | Verification Evidence (`npm test`: `9 / 9` Passed + Live Vercel Probes) |
| :--- | :--- | :--- |
| **G1: Zero Overselling** | `runInTx` transactions, `FOR SHARE` on `concerts`, deterministic `ORDER BY id ASC FOR UPDATE` / `SKIP LOCKED` in `src/services/holdService.js`, partial unique indexes `uq_active_hold_seat` & `uq_active_booking_seat` | `Concurrency #1 & #3` (`[201, 409]` on simultaneous `A1` and overlapping `[A2,A3]`/`[A3,B1]`); `Concurrency #2` (`100` concurrent requests on `10` seats -> `10` x `201`, `90` x `409`, `0` double allocations); `Concurrency #10` (rollback + unique index failure) |
| **G2: Hold Expiration** | PostgreSQL `NOW()` `expires_at` (`120s` default), `{ expiredCommit: true }` pattern, `expireLapsedHoldsInTx` & `sweepExpiredHolds` (`src/services/expiryWorker.js`), `serverTime` countdown calibration | `Concurrency #7, #8 & #9` (`1s` TTL raced against `confirmHold` + `3` concurrent workers -> `409` & single release); direct backdated `confirmHold` without sweeper -> `409 HOLD_EXPIRED` & seats freed |
| **G3: Idempotent Confirm** | `holds ... FOR UPDATE` row lock, `UNIQUE(user_id, idempotency_key)` + SHA-256 `request_hash`, `UNIQUE(hold_id)` in `src/services/bookingService.js`, `Idempotent-Replayed` header | `Concurrency #4, #5 & #6` (`8` simultaneous identical confirms -> same `booking.id`, sequential retry -> `Idempotent-Replayed: true`, tampered payload -> `409`, different key on confirmed hold -> `409`, `1` DB row); live Vercel confirm (`CB-F1470A44`) + replay (`true`) |
| **G4: Security & Ownership** | DB-backed JWT + `revoked_tokens` `jti` lookup on `POST /api/auth/logout`, `requireRole('organizer')`, owner checks (`403`), Zod schemas (`src/validation/schemas.js`), `errorHandler` | `Security & Inventory` & logout/delete tests (`401` unauthenticated/revoked JWT, `403` attendee organiser block, forged `userId` ignored, `403` cross-user hold/booking isolation, `403`/`409` concert delete guards, `429` rate limit); live Vercel unauthenticated `/api/bookings/me` -> `401` |
| **G5: Reconciliation** | Single source of truth (`seats`, active `hold_seats`, active `booking_seats`), `reconcileConcert` in `src/services/concertService.js` (`GET /api/events/:id/reconcile`) | Functional, cancel, expiry & reconciliation tests (`reconciled === true`, `doubleAllocatedSeats === 0`); live Vercel reconcile across all `4` Neon `main` concerts (`reconciled=true`, `double=0`) |

---

## API Endpoints

| Method & Path | Auth / Role | Description |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Database health check (`{ ok, now, storage: 'postgresql' }`) |
| `POST /api/auth/register` | Public + Rate Limit | Register attendee or organizer account (`POST /api/auth/signup` alias) |
| `POST /api/auth/login` | Public + Rate Limit | Log in and issue JWT cookie + token |
| `POST /api/auth/logout` | Public / Optional Auth | Revoke token `jti` in `revoked_tokens` and clear auth cookie |
| `GET /api/auth/me` | Required | Get authenticated user profile |
| `GET /api/events` | Optional Auth | Browse/search/filter/sort concerts |
| `GET /api/events/stream` | Required | Server-Sent Events stream (`event: inventory`) |
| `GET /api/events/organizer/summary` | `organizer` | Organiser KPI summary & concert breakdown |
| `POST /api/events` | `organizer` | Create concert and generate numbered seats |
| `GET /api/events/:id` | Optional Auth | Concert details and summary |
| `PUT /api/events/:id` | `organizer` Owner | Update concert metadata (`PATCH` alias) |
| `DELETE /api/events/:id` | `organizer` Owner | Delete concert (returns `409` if active holds or confirmed bookings exist) |
| `GET /api/events/:id/availability` | Optional Auth | Numbered seat map (`available` / `held` / `booked`) |
| `GET /api/events/:id/reconcile` | Required | Independent DB inventory reconciliation check |
| `POST /api/events/:id/holds` | Required | Hold numbered seats (`seatIds`, `seatCodes`, or `quantity`) |
| `GET /api/holds/:id` | Owner | Inspect active/past hold details |
| `DELETE /api/holds/:id` | Owner | Cancel active hold (`POST /api/holds/:id/cancel` alias) |
| `POST /api/holds/:id/confirm` | Owner | Idempotent booking confirmation (`Idempotency-Key` required) |
| `GET /api/bookings/me` | Required | List signed-in user's holds & bookings (`GET /api/me/bookings` alias) |
| `GET /api/bookings/:id` | Owner | View booking confirmation details |
| `DELETE /api/bookings/:id` | Owner | Cancel confirmed booking (`POST /api/bookings/:id/cancel` alias) |

---

## Local Setup & Commands

1. **Install dependencies:**
   ```powershell
   npm install
   ```
2. **Configure environment:** Copy `.env.example` to `.env` and set `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, and `JWT_SECRET`.
3. **Run Prisma migrations & generate client:**
   ```powershell
   npx prisma generate
   npx prisma migrate deploy
   ```
4. **Seed sample concerts & demo accounts:**
   ```powershell
   npm run db:seed
   ```
   - Demo Organiser: `organizer@concertbooking.live` / `password123`
   - Demo Attendee: `alex@concertbooking.live` / `password123`
5. **Run syntax check (`lint`), frontend build, and PostgreSQL tests:**
   ```powershell
   npm run lint
   npm run build
   npm test
   ```
6. **Run locally in development (Express + Vite):**
   ```powershell
   npm run dev
   ```
7. **Build & run production server:**
   ```powershell
   npm start
   ```

---

## Deployment Guide (Vercel Full-Stack + GitHub Pages + Neon)

- **Live Production App (Vercel + Neon PostgreSQL):** https://concert-booking-client.vercel.app/
  - Uses [vercel.json](vercel.json) (`installCommand: "npm install --include=dev"`, `buildCommand: "npx prisma generate && npm run build"`, `outputDirectory: "dist"`, SPA + `/api/(.*)` rewrites) and serverless Express adapter [api/index.js](api/index.js) backed by Neon PostgreSQL (`prisma/schema.prisma` includes `binaryTargets = ["native", "rhel-openssl-3.0.x"]`).
- **Database (Neon):** Connected to the existing Neon PostgreSQL `main` branch (`4` seeded concerts preserved); schema managed via `npx prisma migrate deploy` with `DATABASE_URL_UNPOOLED`.
- **Optional Persistent Worker Host (Render):** Deploy `node src/server.js` (or [Dockerfile](Dockerfile)) if persistent 5-second background `setInterval` sweeping and long-lived push SSE connections are needed alongside lazy PostgreSQL `NOW()` expiry.
- **GitHub Pages Static Frontend:** https://pravalika1020.github.io/Concert-Booking/ — [.github/workflows/static.yml](.github/workflows/static.yml) builds Vite with `VITE_BASE_PATH=/Concert-Booking/`, sets `<BrowserRouter basename={import.meta.env.BASE_URL}>`, copies `dist/index.html` to `dist/404.html`, and deploys `dist/` (requires setting repository variable `VITE_API_BASE_URL=https://concert-booking-client.vercel.app` for cross-origin API calls from GitHub Pages).

---

## Verified Checks & Known Limitations

- **Verified Backend & Build Checks:** `npm run lint` (`24` JavaScript files passed), `npm run build` (`vite build`, `2,229` modules in `3.52s`), `npm test` against Neon PostgreSQL `test` branch (**`9 / 9` tests passed** in `89.97s`), and live HTTP E2E checks on `https://concert-booking-client.vercel.app/` (`/`, CSS/JS assets, `/api/health`, `/api/events`, login, hold `A1`, idempotent confirm `CB-F1470A44`, and cancel cleanup).
- **Automated Browser UI Testing Not Completed:** End-to-end automated browser click testing (Chrome DevTools / Playwright) was **not** completed in this environment because Chrome DevTools remote debugging (`DevToolsActivePort`) was unavailable locally.
- **Serverless SSE & Sweeper on Vercel:** On Vercel Functions (`process.env.VERCEL`), the background `setInterval` sweeper is disabled and `/api/events/stream` closes after the initial `connected` event so functions do not idle-timeout; lazy PostgreSQL `NOW()` hold expiration still runs atomically on every read/write and the seat map polls every 4 seconds.
- **No Real Payment Gateway:** Checkout computes authoritative ticket totals from database seat prices and confirms bookings without external Stripe/Razorpay payment capture.
