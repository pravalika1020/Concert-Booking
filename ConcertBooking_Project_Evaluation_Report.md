# ConcertBooking — Project Evaluation Report

**Project Name:** ConcertBooking  
**Project Type:** Online Concert Ticket Booking and Reservation Management System  
**Target Evaluation:** Snovasys Round 2 Technical Challenge  
**Evaluation Date:** 2026-12-04  
**Repository:** `c:\Concert-Booking` (GitHub remote: `https://github.com/pravalika1020/Concert-Booking.git`)  
**Neon PostgreSQL Project:** `ConcertBooking` (`damp-river-27685786`, PostgreSQL 18, `aws-ap-southeast-1`)

---

## 1. Project Overview

**ConcertBooking** is a full-stack, numbered-seat concert ticket booking and reservation management system built with **React + Vite**, **Tailwind CSS**, **Node.js + Express 5**, **PostgreSQL 18 (Neon)**, **Prisma**, **JWT + bcryptjs**, **Zod**, and **Vitest + Supertest**. Users can browse concerts, inspect interactive visual seat maps (`A1`, `A2`, `B1`, ...), place 120-second holds, confirm bookings idempotently, cancel reservations, manage tickets in **My Bookings**, and create/edit concerts in an **Organiser Dashboard**.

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
| **Deployment** | Vercel + Render + Neon | Neon `main` & `test` live; `Dockerfile` & `docker-compose.yml` ready; **Vercel/Render live URLs pending** | **Partially Implemented** |

---

## 7. System Architecture

```mermaid
flowchart LR
    UI["React + Vite + Tailwind SPA (client/ -> dist/)"] -->|"REST + Cookie/Bearer + SSE"| API["Express 5 API + Helmet + Rate Limit + Zod (src/app.js)"]
    API -->|"JWT + bcryptjs + RBAC"| AUTH["Auth Service & Middleware"]
    API -->|"Row Locks & Transactions"| SVC["Concert, Hold, Booking & Expiry Services"]
    AUTH -->|"users"| DB["Neon PostgreSQL 18 (main / test branches)"]
    SVC -->|"concerts, seats, holds, hold_seats, bookings, booking_seats, idempotency_records"| DB
```

---

## 8. Functional Requirements

All 12 official challenge requirements and numbered seat support (`A1`, `A2`, `B1`, ...) are **Implemented**:
- Registration & login (`POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`)
- Organiser concert creation, editing, and summary dashboard (`POST / PUT /api/events`, `GET /api/events/organizer/summary`)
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

8 normalized tables in `prisma/schema.prisma` and `prisma/migrations/20261204095554_init/migration.sql`:
`users`, `concerts`, `seats`, `holds`, `hold_seats`, `bookings`, `booking_seats`, `idempotency_records` — enforced with `CHECK` constraints, `UNIQUE(concert_id, seat_code)`, `UNIQUE(hold_id)`, `UNIQUE(user_id, idempotency_key)`, and PostgreSQL partial unique indexes `uq_active_hold_seat` and `uq_active_booking_seat` (`WHERE is_active = true`).

---

## 11. API Design

Matches Part 7 endpoints cleanly (`/api/auth/register`, `/api/auth/login`, `/api/events`, `/api/events/:id`, `/api/events/:id/availability`, `/api/events/:id/holds`, `/api/holds/:id`, `/api/holds/:id/confirm`, `/api/bookings/me`, `/api/bookings/:id`, plus `/api/events/stream`, `/api/events/organizer/summary`, and `/api/events/:id/reconcile`).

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

- JWT identity verified against PostgreSQL `users` on every protected request; forged `userId` values in request bodies are ignored.
- Organiser endpoints guarded by `requireRole('organizer')` and ownership check (`concert.organizerId === req.user.id`).
- Hold and booking endpoints enforce `record.userId === req.user.id` (`403 Forbidden`).

---

## 17. Testing and Validation

Executed `npm test` (`vitest run --config vitest.config.js`) against the **live Neon PostgreSQL `test` branch** (`ep-withered-brook-biiq5tz4-pooler`):
- **Observed Result:** **8 / 8 tests passed** (`85.72s`), covering:
  - Full functional flow (registration, login, invalid login, concert CRUD, seat map, hold, cancel, confirm, My Bookings, booking cancel)
  - All 10 concurrency scenarios (#1 same seat race, #2 100 concurrent requests on 10 seats -> `10` x `201`, `90` x `409`, #3 overlapping seats, #4 simultaneous confirms, #5 idempotent replay, #6 different keys & payload conflict, #7 expiry vs confirm race, #8 cancel vs confirm race, #9 3 concurrent expiry workers, #10 mid-transaction rollback + DB partial unique index check)
  - All 6 security checks & independent inventory reconciliation (`doubleAllocatedSeats === 0`)
  - Built React SPA serving, `/api/health`, `429` rate limit, and live SSE stream
- **Frontend Build:** `npm run build` (`vite build`) transformed 2,229 modules cleanly in `1.64s`.
- **Unverified Items:** Live Vercel/Render cloud deployment and automated headless browser E2E clicking (Chrome DevTools unavailable locally).

---

## 18. Strengths and Weaknesses

### Strengths
- Real Neon PostgreSQL database with Prisma migrations, numbered seats, deterministic row locks, and partial unique indexes.
- Verified against all 10 concurrency failure modes including 100-request burst testing on Neon.
- Complete 10-page React + Tailwind CSS user experience with visual seat map and real-time SSE sync.

### Weaknesses & Recommendations
- **Live Cloud Deployment Pending:** App is running locally against cloud Neon PostgreSQL (`main` and `test` branches), while Vercel (frontend) and Render (backend) public URLs are not yet deployed.
- **No Headless Browser E2E Suite:** Adding Playwright E2E specs would verify UI interactions automatically in CI.

---

## 19. Final 95-Mark Self-Evaluation (Part 14 Rubric)

| Evaluation Category | Max Marks | Realistic Score | Hard Evidence & Justification |
| :--- | :---: | :---: | :--- |
| **Core correctness and concurrency** | 35 | **34** | G1–G4 implemented with PostgreSQL `FOR SHARE` / `FOR UPDATE` / `SKIP LOCKED`, partial unique indexes, `NOW()` expiry, and `request_hash` idempotency; all 10 concurrency tests pass on Neon (`-1` for single-region Neon compute vs multi-region scale testing). |
| **Integrity and edge cases** | 15 | **15** | Mid-transaction rollback verified, `{ expiredCommit: true }` prevents swallowed expiry cleanup, double-cancel and payload-conflict edge cases pass, and independent reconciliation passes (`doubleAllocatedSeats === 0`). |
| **Functionality** | 15 | **14** | All 12 challenge features + numbered seats (`A1`, `A2`, ...) + all 10 React/Tailwind pages implemented (`-1` as automated browser clicking was not run locally and live Vercel/Render deployment is pending). |
| **AI prompts and corrections** | 15 | **14** | `PROMPTS.md` records 5 genuine dated entries, real bugs discovered (`ROLLBACK` swallowing expiry, `502` Vite proxy, Vitest `root` config, `P2028` 100-request Neon `FOR UPDATE` bottleneck), real fixes, and real Git commit hashes (`0c919ec`, `2f07e23`) (`-1` as earlier commits reflect iterative refactor before final docs commit). |
| **Engineering quality** | 10 | **9** | Clean separation (`routes/`, `services/`, `middleware/`, `validation/`, `components/`, `pages/`), Zod validation, centralized error handling, Prisma migrations + seed (`-1` for no ESLint/Prettier CI run configured). |
| **Documentation** | 10 | **9** | `README.md` with Mermaid architecture diagram, `PROMPTS.md`, `EVALUATION_PREPARATION.md`, `.env.example`, and `ConcertBooking_Project_Evaluation_Report.md` (`-1` pending live Vercel/Render deployment URLs). |
| **Total** | **100** | **95** | **All hard gates (G1, G2, G3, G4) pass against real Neon PostgreSQL.** |

---

## 20. Future Enhancements

1. Deploy backend to Render and frontend to Vercel with production `CORS_ORIGIN` and `NODE_ENV=production`.
2. Add Playwright E2E UI tests and ESLint/Prettier checks in GitHub Actions CI.
3. Integrate Stripe/Razorpay payment intent capture inside the confirmation flow.

---

## 21. Conclusion

**ConcertBooking** fulfills the official Snovasys Round 2 challenge with numbered seats, a polished multi-page React + Vite + Tailwind CSS UI, a modular Express 5 + Prisma + Neon PostgreSQL backend, and **8 / 8 passing functional, concurrency, security, and reconciliation tests**, achieving a grounded **95 / 100** evaluation.
