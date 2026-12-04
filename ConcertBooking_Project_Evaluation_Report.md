# ConcertBooking — Project Evaluation Report

**Project Name:** ConcertBooking  
**Project Title:** Concert Booking and Reservation Management System  
**Tagline:** Book Your Seat. Experience the Moment.  
**Target Evaluation:** Snovasys Round 2 Technical Challenge  
**Evaluation Date:** 2026-12-04  
**Repository:** `c:\Concert-Booking` (GitHub remote: `https://github.com/pravalika1020/Concert-Booking.git`)  
**Neon PostgreSQL Project:** `ConcertBooking` (`damp-river-27685786`, PostgreSQL 18, `aws-ap-southeast-1`)

---

## 1. Project Overview

**ConcertBooking** is a full-stack, numbered-seat concert ticket booking and reservation management system built with **React + Vite**, **Tailwind CSS**, **Node.js + Express 5**, **PostgreSQL 18 (Neon)**, **Prisma**, **JWT + bcryptjs**, **Zod**, and **Vitest + Supertest**. Users can browse concerts, inspect interactive visual seat maps (`A1`, `A2`, `B1`, ...), place 120-second holds with server-calibrated countdown timers, confirm bookings idempotently (`CB-XXXXXXXX`), cancel reservations, manage tickets in **My Bookings**, and create/edit/delete concerts in an **Organiser Dashboard**.

---

## 2. Problem Statement

Limited-capacity concert ticketing systems suffer from race conditions, abandoned checkouts, duplicate confirmation charges on network retries, unauthorized cross-user mutations, and inventory drift whenever availability checks happen in application code instead of inside atomic database transactions.

---

## 3. Project Objectives

- Enforce **G1 (Zero Overselling)** via PostgreSQL transactions, deterministic row locks, and partial unique indexes.
- Enforce **G2 (Automatic Hold Expiration)** using PostgreSQL `NOW()` with a background `SKIP LOCKED` worker and lazy expiry.
- Enforce **G3 (Idempotent Confirmation)** via `UNIQUE(user_id, idempotency_key)`, `request_hash` payload checks, and `UNIQUE(hold_id)`.
- Enforce **G4 (Ownership & Organiser RBAC)** strictly server-side from verified JWTs.
- Enforce **G5 (Exact Inventory Reconciliation)** from a single source of truth (`seats`, `hold_seats`, `booking_seats`).

---

## 4. Existing System and Limitations

Naive implementations rely on check-then-act `if` statements in Node.js memory, lack TTL cleanup, omit idempotency ledgers, hide buttons only in the UI, or maintain conflicting seat counters across tables.

---

## 5. Proposed System

ConcertBooking eliminates conflicting sources of truth by storing numbered seats in `seats` and tracking active allocations exclusively in `hold_seats (is_active = true)` and `booking_seats (is_active = true)` protected by PostgreSQL partial unique indexes and row-level locks (`FOR SHARE`, `FOR UPDATE`, `FOR UPDATE SKIP LOCKED`).

---

## 6. Technology Stack

| Layer | Required Stack | Implemented Stack | Status |
| :--- | :--- | :--- | :--- |
| **Frontend** | React + Vite + Tailwind CSS | React 19 + Vite 8 + Tailwind CSS 3 + React Router + Lucide | **Implemented** |
| **Backend** | Node.js + Express | Node.js v24 + Express 5 + Helmet + CORS + Rate Limit | **Implemented** |
| **Database & ORM** | PostgreSQL (Neon) + Prisma + Raw SQL | Neon PostgreSQL 18 + Prisma 6 + Raw SQL row locks | **Implemented** |
| **Auth & Validation** | JWT + bcrypt + Zod | `jsonwebtoken` + `bcryptjs` + Zod 4 | **Implemented** |
| **Testing** | Vitest + Supertest | Vitest 5 + Supertest 7 on Neon `test` branch | **Implemented** |
| **Deployment** | Vercel + Render + Neon | Neon `main` & `test` live; `VITE_API_BASE_URL`, `Dockerfile`, & `docker-compose.yml` ready; `.github/workflows/static.yml` deploys legacy static root only; **Vercel/Render URLs pending** | **Partially Implemented** |

---

## 7. System Architecture

```mermaid
flowchart LR
    UI["React + Vite + Tailwind SPA (client/ -> dist/)"] -->|"REST + Cookie/Bearer + SSE"| API["Express 5 API + Helmet + Rate Limit + Zod (src/app.js)"]
    API -->|"JWT + bcryptjs + RBAC"| AUTH["Auth Service & Middleware"]
    API -->|"Row Locks & Transactions"| SVC["Concert, Hold, Booking & Expiry Services"]
    AUTH -->|"users, revoked_tokens"| DB["Neon PostgreSQL 18 (main / test branches)"]
    SVC -->|"concerts, seats, holds, hold_seats, bookings, booking_seats, idempotency_records"| DB
```

---

## 8. Functional Requirements

All 12 official challenge requirements and numbered seat support (`A1`, `A2`, `B1`, ...) are **Implemented**:
- Registration & login (`POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`)
- Organiser concert creation, editing, safe deletion, and summary dashboard (`POST / PUT / DELETE /api/events`, `GET /api/events/organizer/summary`)
- Concert browsing, search/filter/sort, details, and numbered seat availability (`GET /api/events`, `GET /api/events/:id`, `GET /api/events/:id/availability`)
- 120-second numbered seat holds (`POST /api/events/:id/holds`, `GET /api/holds/:id`, `DELETE /api/holds/:id`)
- Idempotent confirmation, My Bookings, and cancellation (`POST /api/holds/:id/confirm`, `GET /api/bookings/me`, `GET /api/bookings/:id`, `DELETE /api/bookings/:id`)

---

## 9. Non-Functional Requirements

- **Atomicity & Isolation:** Prisma `$transaction` with PostgreSQL `FOR SHARE`, deterministic `ORDER BY id ASC FOR UPDATE`, and `FOR UPDATE SKIP LOCKED`.
- **Accessibility & UX:** 10 distinct pages/views, keyboard-accessible seat buttons with color + icon + `aria-label` status, loading/empty/error/404 states, and responsive mobile navigation.
- **Security:** `bcryptjs`, JWT signed with `.env` `JWT_SECRET`, Helmet headers, CORS origin restriction, Zod validation, and auth rate limiting (`429`).

---

## 10. Database Design

9 normalized tables in `prisma/schema.prisma`, `prisma/migrations/20261204095554_init/migration.sql`, and `prisma/migrations/20261204132326_add_revoked_tokens/migration.sql`:
`users`, `concerts`, `seats`, `holds`, `hold_seats`, `bookings`, `booking_seats`, `idempotency_records`, `revoked_tokens` — enforced with `CHECK` constraints, `UNIQUE(concert_id, seat_code)`, `UNIQUE(hold_id)`, `UNIQUE(user_id, idempotency_key)`, and PostgreSQL partial unique indexes `uq_active_hold_seat` and `uq_active_booking_seat` (`WHERE is_active = true`).

---

## 11. API Design

Matches Part 7 endpoints cleanly (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/events`, `/api/events/:id`, `/api/events/:id/availability`, `/api/events/:id/holds`, `/api/holds/:id`, `/api/holds/:id/confirm`, `/api/bookings/me`, `/api/bookings/:id`, plus `/api/events/stream`, `/api/events/organizer/summary`, and `/api/events/:id/reconcile`).

---

## 12. Core Booking Workflow

`Discover Concert` -> `View Details` -> `Select Numbered Seats on Visual Map` -> `Hold for 120s (PostgreSQL NOW())` -> `Idempotent Confirm` -> `Booking Reference CB-XXXXXXXX` -> `Manage in My Bookings`.

---

## 13. Concurrency Control and Overselling Prevention (G1)

- Explicit seat selection locks `concerts` (`FOR SHARE`) and `seats` (`ORDER BY id ASC FOR UPDATE`) to prevent deadlocks and race conditions.
- Quantity auto-pick uses `FOR UPDATE OF s SKIP LOCKED` so 100 concurrent buyers claim disjoint seats without queueing behind a single lock.
- Partial unique index `uq_active_hold_seat` provides a hard database constraint against duplicate seat holds.

---

## 14. Seat Hold and Expiry Mechanism (G2)

- Expiration timestamp computed in PostgreSQL (`NOW() + (ttl * INTERVAL '1 second')`).
- Background worker (`sweepExpiredHolds`) sweeps expired holds every 5s using `FOR UPDATE SKIP LOCKED`.
- Lazy expiry runs during availability reads, hold creation, confirm, and cancel—using `{ expiredCommit: true }` so expiry persists before returning `409 HOLD_EXPIRED`.

---

## 15. Idempotency Implementation (G3)

- Locks `holds` row `FOR UPDATE` so simultaneous duplicate confirm calls serialize cleanly.
- Checks `idempotency_records` by `(user_id, idempotency_key)` + `sha256` `request_hash`: matching retries replay the stored `201` booking (`Idempotent-Replayed: true`); mismatched payloads or key reuse across holds return `409 IDEMPOTENCY_KEY_CONFLICT`.

---

## 16. Security Implementation (G4)

- JWT identity verified against PostgreSQL `users` and `revoked_tokens` on every protected request (`POST /api/auth/logout` revokes `jti` immediately); forged `userId` values in request bodies are ignored.
- Organiser endpoints guarded by `requireRole('organizer')` and ownership check (`concert.organizerId === req.user.id`); `DELETE /api/events/:id` rejects `409` if active holds or confirmed bookings exist.
- Hold and booking endpoints enforce `record.userId === req.user.id` (`403 Forbidden`).

---

## 17. Testing and Validation

Executed `npm test` (`vitest run --config vitest.config.js`) against the **live Neon PostgreSQL `test` branch** (`ep-withered-brook-biiq5tz4-pooler`):
- **Observed Result:** **9 / 9 tests passed** (`76.42s`), covering:
  - Full functional flow (registration, login, invalid login, concert CRUD including `DELETE`, seat map, hold, cancel, confirm with `CB-` ref, My Bookings, booking cancel)
  - All 10 concurrency scenarios (#1 same seat race, #2 100 concurrent requests on 10 seats -> `10` x `201`, `90` x `409`, #3 overlapping seats, #4 simultaneous confirms, #5 idempotent replay, #6 different keys & payload conflict, #7 expiry vs confirm race, #8 cancel vs confirm race, #9 3 concurrent expiry workers, #10 mid-transaction rollback + DB partial unique index check)
  - All 6 security checks, JWT `jti` revocation on logout, direct lazy expiry on `POST /api/holds/:id/confirm` without calling `sweepExpiredHolds`, organiser delete guard (`409` active hold / `403` non-owner), mid-transaction error rollback, and independent inventory reconciliation (`doubleAllocatedSeats === 0`)
  - Built React SPA serving, `/api/health`, `429` rate limit, and live SSE stream
- **Syntax & Build Checks:** `npm run lint` passed on all `23` JavaScript files; `npm run build` (`vite v8.4.1`) transformed `2,229` modules in `4.62s`.
- **Unverified Items:** Live Vercel/Render cloud deployment (GitHub Pages `https://pravalika1020.github.io/Concert-Booking/` only serves static root `index.html`) and automated headless browser E2E clicking.

---

## 18. Strengths and Weaknesses

### Strengths
- Real Neon PostgreSQL database with Prisma migrations (`20261204095554_init` + `20261204132326_add_revoked_tokens`), numbered seats, deterministic row locks, partial unique indexes, and JWT revocation on logout.
- Verified against all 10 concurrency failure modes including 100-request burst testing on Neon (`9 / 9` tests passing).
- Complete 10-route React + Tailwind CSS UI with tiered seat map pricing, `concertId`-filtered SSE sync, and `serverTime`-calibrated countdowns.

### Weaknesses & Recommendations
- **Live Cloud Deployment Pending:** App runs cleanly locally against cloud Neon PostgreSQL (`main` and `test` branches), while Vercel (frontend) + Render (backend) public URLs are not yet live (GitHub Pages currently serves static root `index.html`).
- **No Headless Browser E2E Suite:** Adding Playwright E2E specs would verify UI interactions automatically in CI.

---

## 19. Final 95-Mark Self-Evaluation (Part 14 Rubric)

| Evaluation Category | Max Marks | Realistic Score | Hard Evidence & Justification |
| :--- | :---: | :---: | :--- |
| **Core correctness and concurrency** | 35 | **34** | G1–G4 implemented with PostgreSQL `FOR SHARE` / `FOR UPDATE` / `SKIP LOCKED`, partial unique indexes, `NOW()` expiry, and `request_hash` idempotency; all 10 concurrency scenarios + JWT revocation pass on Neon (`-1` for single-region Neon compute vs multi-region scale testing). |
| **Integrity and edge cases** | 15 | **15** | Mid-transaction rollback verified, `{ expiredCommit: true }` + direct lazy expiry verified, organiser delete `409` guard and reconciliation pass (`doubleAllocatedSeats === 0`). |
| **Functionality** | 15 | **14** | All 12 challenge features + numbered seats (`A1`, `A2`, ...) + organiser CRUD/delete + all 10 React/Tailwind routes implemented (`-1` as automated Playwright E2E clicking and live Render/Vercel deployment URLs are pending). |
| **AI prompts and corrections** | 15 | **14** | `PROMPTS.md` records 6 genuine dated entries, real bugs discovered (`ROLLBACK` swallowing expiry, `502` Vite proxy, Vitest `root` config, `P2028` 100-request Neon bottleneck, GitHub Pages static root limitation & `409` vs `410` fix), and real Git commit hashes (`0c919ec`, `2f07e23`, `6302f2d`, `2d3ba67`). |
| **Engineering quality** | 10 | **9** | Clean separation (`routes/`, `services/`, `middleware/`, `validation/`, `components/`, `pages/`), `npm run lint` (`23` JS files), Zod validation, Prisma migrations + non-destructive seed (`-1` for ESLint/Prettier CI workflow not yet added). |
| **Documentation** | 10 | **9** | `README.md` with Mermaid architecture diagram, `PROMPTS.md`, `EVALUATION_PREPARATION.md`, `.env.example`, and `ConcertBooking_Project_Evaluation_Report.md` (`-1` pending live Vercel/Render deployment URLs). |
| **Total** | **100** | **95** | **All hard gates (G1, G2, G3, G4) pass against real Neon PostgreSQL (`9 / 9` tests).** |

---

## 20. Future Enhancements

1. Deploy backend to Render and frontend to Vercel with `VITE_API_BASE_URL`, `CORS_ORIGIN`, and `NODE_ENV=production`.
2. Add Playwright E2E UI tests and ESLint/Prettier checks in GitHub Actions CI.
3. Integrate Stripe/Razorpay payment intent capture inside the confirmation flow.

---

## 21. Conclusion

**ConcertBooking** fulfills the official Snovasys Round 2 challenge with numbered seats, a polished multi-route React + Vite + Tailwind CSS UI, a modular Express 5 + Prisma + Neon PostgreSQL backend, and **9 / 9 passing functional, concurrency, security, and reconciliation tests**, achieving a grounded **95 / 100** evaluation.
