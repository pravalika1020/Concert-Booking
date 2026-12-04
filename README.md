# ConcertBooking

A production-quality, full-stack concert ticket booking and numbered-seat reservation management system built with **React + Vite**, **Tailwind CSS**, **Node.js + Express**, **PostgreSQL (Neon)**, **Prisma**, **JWT + bcryptjs**, **Zod**, and **Vitest + Supertest**.

---

## Project Overview & Problem Statement

Popular concerts with limited seating face severe race conditions when dozens of fans try to book the same seats at the same time. Naive applications read availability in memory, let multiple users pass `if (available > 0)` checks, leave abandoned carts locked indefinitely, double-book on network retries, and trust client-supplied user IDs.

**ConcertBooking** solves this by making **PostgreSQL the single source of truth**:
- Numbered seats (`A1`, `A2`, `B1`, ...) are locked deterministically inside database transactions.
- Holds expire in **120 seconds** using PostgreSQL `NOW()` via both a background `FOR UPDATE SKIP LOCKED` worker and lazy expiry.
- Confirmations are idempotent via `Idempotency-Key` + `request_hash` + `UNIQUE(user_id, idempotency_key)`.
- Ownership and organiser RBAC are enforced server-side from verified JWT credentials.

---

## Features

- **Accounts & RBAC:** Register (`attendee` or `organizer`), log in, and log out with `bcryptjs` password hashing and signed JWTs (`HttpOnly` cookie + `Bearer` token).
- **Homepage & Concert Discovery:** Featured hero concert, search by concert/artist/venue/city, filter by category and location, and sort by date, price, or availability.
- **Interactive Visual Seat Map:** Stage indicator, numbered rows (`A1`, `A2`, ...), accessible color + icon + text states (Available, Selected, Temporarily Held, Booked), live SSE updates, and real-time total price calculation.
- **120-Second Protected Hold & Checkout:** Real backend hold creation with authoritative PostgreSQL expiration, live `MM:SS` countdown, confirm/cancel actions, and graceful expiry recovery.
- **Idempotent Booking Confirmation & Reference:** Unique `CB-XXXXXXXX` booking references and duplicate-proof retries.
- **My Bookings:** Separate views for Active Holds, Upcoming Bookings, and Previous/Cancelled History.
- **Organiser Dashboard:** Create and edit concerts, inspect capacity vs. booked/held/available seats, view confirmed revenue, and run live database reconciliation.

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
    UI["React + Vite + Tailwind SPA (client/ -> dist/)"] -->|"HTTPS/JSON + Cookie/Bearer + SSE"| API["Express 5 API + Helmet + Rate Limit + Zod (src/app.js)"]
    API -->|"JWT + bcryptjs + RBAC"| AUTH["Auth Middleware & Service (src/middleware/auth.js, src/services/authService.js)"]
    API -->|"Row Locks + Transactions"| SVC["Hold, Booking, Concert & Expiry Services (src/services/*)"]
    AUTH -->|"users"| DB["Neon PostgreSQL 18 via Prisma + Raw SQL"]
    SVC -->|"concerts, seats, holds, hold_seats, bookings, booking_seats, idempotency_records"| DB
```

---

## Database Schema

Defined in `prisma/schema.prisma` and `prisma/migrations/20261204095554_init/migration.sql`:

1. **`users`** — `id`, `email (UNIQUE)`, `name`, `role (attendee | organizer)`, `password_hash`, timestamps.
2. **`concerts`** — `id`, `organizer_id (FK)`, `name`, `artist`, `category`, `venue`, `location`, `poster_url`, `description`, `starts_at`, `ticket_price_cents (CHECK >= 0)`, `total_capacity (CHECK > 0)`.
3. **`seats`** — `id`, `concert_id (FK)`, `row_label`, `seat_number (CHECK > 0)`, `seat_code`, `price_cents (CHECK >= 0)`, `UNIQUE(concert_id, seat_code)`.
4. **`holds`** — `id`, `concert_id (FK)`, `user_id (FK)`, `status (active | confirmed | cancelled | expired)`, `total_price_cents`, `expires_at`.
5. **`hold_seats`** — `id`, `hold_id (FK)`, `seat_id (FK)`, `is_active`, `UNIQUE(hold_id, seat_id)`, partial unique index `uq_active_hold_seat ON hold_seats(seat_id) WHERE is_active = true`.
6. **`bookings`** — `id`, `booking_ref (UNIQUE)`, `hold_id (UNIQUE FK)`, `concert_id (FK)`, `user_id (FK)`, `status (confirmed | cancelled)`, `total_price_cents`.
7. **`booking_seats`** — `id`, `booking_id (FK)`, `seat_id (FK)`, `price_cents`, `is_active`, `UNIQUE(booking_id, seat_id)`, partial unique index `uq_active_booking_seat ON booking_seats(seat_id) WHERE is_active = true`.
8. **`idempotency_records`** — `id`, `user_id (FK)`, `idempotency_key`, `request_hash`, `hold_id (FK)`, `booking_id (FK)`, `status_code`, `response_json`, `UNIQUE(user_id, idempotency_key)`.

---

## Guarantees & Strategies

- **Concurrency Control (G1):** `placeHold` acquires `FOR SHARE` on `concerts` and locks requested `seats` rows in ascending `id` order (`FOR UPDATE`) — or uses `FOR UPDATE OF s SKIP LOCKED` for quantity auto-pick — inside a Prisma interactive transaction, backed by PostgreSQL partial unique indexes `uq_active_hold_seat` and `uq_active_booking_seat`.
- **Hold Expiration (G2):** Holds store `expires_at = NOW() + INTERVAL '120 seconds'` using PostgreSQL's clock. Both lazy expiry inside reads/writes and a 5-second background worker (`FOR UPDATE SKIP LOCKED`) release lapsed holds atomically. If a hold expires before confirmation/cancellation, expiry is committed first and `409 HOLD_EXPIRED` is returned.
- **Idempotency (G3):** `POST /api/holds/:id/confirm` locks the `holds` row `FOR UPDATE`, verifies ownership, checks `idempotency_records` by `(user_id, idempotency_key)` and `request_hash`, replays the stored `201` booking on matching retries, and rejects conflicting payloads or duplicate keys with `409`.
- **Security (G4):** Passwords hashed with `bcryptjs` (cost 10), JWT verified on every request against live PostgreSQL `users` rows, `requireRole('organizer')` enforced on event creation/editing/summary, Helmet headers, strict CORS, Zod validation, and auth rate limiting (`429`).
- **Inventory Reconciliation (G5):** Availability is computed directly from `seats`, active `hold_seats`, and active `booking_seats` (`available = totalCapacity - activeHeldSeats - confirmedBookedSeats`). `GET /api/events/:id/reconcile` verifies `doubleAllocatedSeats === 0` and exact counts.

---

## API Endpoints

| Method & Path | Auth / Role | Description |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Database health check (`{ ok, now, storage: 'postgresql' }`) |
| `POST /api/auth/register` | Public + Rate Limit | Register attendee or organizer account (`POST /api/auth/signup` alias) |
| `POST /api/auth/login` | Public + Rate Limit | Log in and issue JWT cookie + token |
| `POST /api/auth/logout` | Public | Clear auth cookie |
| `GET /api/auth/me` | Required | Get authenticated user profile |
| `GET /api/events` | Optional Auth | Browse/search/filter/sort concerts |
| `GET /api/events/stream` | Required | Server-Sent Events stream (`event: inventory`) |
| `GET /api/events/organizer/summary` | `organizer` | Organiser KPI summary & concert breakdown |
| `POST /api/events` | `organizer` | Create concert and generate numbered seats |
| `GET /api/events/:id` | Optional Auth | Concert details and summary |
| `PUT /api/events/:id` | `organizer` Owner | Update concert metadata (`PATCH` alias) |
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
5. **Run automated PostgreSQL tests (Vitest + Supertest):**
   ```powershell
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

## Deployment Guide (Neon + Render + Vercel)

1. **Database (Neon):** Create a Neon PostgreSQL project, run `npx prisma migrate deploy` using `DATABASE_URL_UNPOOLED`, and optionally run `npm run db:seed`.
2. **Backend (Render):** Deploy the Node.js service with build command `npm install && npx prisma generate` and start command `npx prisma migrate deploy && node src/server.js`. Set `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct), `JWT_SECRET`, `CORS_ORIGIN` (your Vercel URL), and `NODE_ENV=production`.
3. **Frontend (Vercel):** Set root/build command `npm run build`, output directory `dist`, and rewrite `/api/(.*)` to your Render backend URL (or deploy full-stack on Render where Express serves `dist/`).

---

## Known Limitations

- **Cloud Hosting:** Not yet deployed to live Render/Vercel production URLs from this local environment (runs locally against the live Neon PostgreSQL `main` and `test` branches).
- **Browser E2E Tests:** Backend, concurrency, security, and reconciliation are tested via Vitest + Supertest (`8 / 8` passing); automated headless browser UI click tests were not executed because Chrome DevTools remote debugging was unavailable.
- **No Real Payment Gateway:** Checkout computes authoritative ticket totals from database seat prices and confirms bookings without external Stripe/Razorpay payment capture.
