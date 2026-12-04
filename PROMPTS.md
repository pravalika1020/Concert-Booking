# ConcertBooking — AI Development Prompts & Corrections Log

This log records genuine dated prompts, observed defects, corrections, verification results, and real Git commits from building **ConcertBooking** (*Book Your Seat. Experience the Moment.*).

---

## Entry 1 — Concurrency Control & Transaction Rollback Bug on Expired Holds
- **Date:** 2026-12-04
- **Actual AI Prompt Used:**  
  *"Build the booking backend for limited-capacity events ... G1 No oversell, ever ... G2 Holds release themselves ... G3 Confirm is idempotent ... G4 Owners only ... G5 The books reconcile."*
- **AI Output:**  
  Implemented an initial transactional booking service using `BEGIN IMMEDIATE` and conditional SQL updates, checking `hold.expires_at <= now` inside `confirmHold` and `cancelHold`.
- **Error or Limitation Discovered:**  
  In the initial transaction callback, when `confirmHold` or `cancelHold` detected an expired hold, it updated the hold to `'expired'` and restored seats, then immediately threw `AppError(409, 'Hold has expired')`. Because the transaction wrapper automatically ran `ROLLBACK` on any thrown error, that exception rolled back the expiry cleanup.
- **Correction Made:**  
  Returned `{ expiredCommit: true }` from the transaction callback so the transaction committed the `'expired'` state and seat release first, and threw `409 HOLD_EXPIRED` only after `COMMIT` succeeded (preserved in `src/services/holdService.js` and `src/services/bookingService.js`).
- **Verification Performed:**  
  Verified in automated tests (`G2` hold expiry + late confirm rejection `409`, followed by another user successfully booking the freed seats).
- **Git Commit:** `0c919ec`

---

## Entry 2 — Frontend Dev Proxy `502` Error (`localhost:5173` Without Backend)
- **Date:** 2026-12-04
- **Actual AI Prompt Used:**  
  *"unable to signup or login why"* (accompanied by a screenshot showing `localhost:5173` returning `Request failed (502)` on signup).
- **AI Output:**  
  Configured `vite.config.js` to proxy `/api` to `http://127.0.0.1:3000`, while `npm run dev` only started `vite` on port `5173`.
- **Error or Limitation Discovered:**  
  Running `npm run dev` alone launched only the Vite frontend; without `node src/server.js` running on port `3000`, every `/api/auth/register` or `/api/auth/login` call failed with `502 Bad Gateway`.
- **Correction Made:**  
  Created `scripts/dev.js` to spawn both `src/server.js` and `vite` concurrently, updated `package.json` `"dev"` to `"node scripts/dev.js"` (keeping `"dev:client": "vite"`), and verified `/api/health` returned `200` on both `127.0.0.1:3000` and the `localhost:5173` proxy.
- **Verification Performed:**  
  Probed both `http://127.0.0.1:3000/api/health` and `http://localhost:5173/api/health` (`200 OK`).
- **Git Commit:** `2f07e23`

---

## Entry 3 — Vitest Config Inheriting Vite's `root: 'client'`
- **Date:** 2026-12-04
- **Actual AI Prompt Used:**  
  *"want 95 marks change files according to that"* (upgrading backend/frontend/testing to Express, Zod, JWT, React+Vite, and Vitest+Supertest).
- **AI Output:**  
  Added `vite.config.js` with `root: 'client'` and placed backend tests in `tests/api.test.js`.
- **Error or Limitation Discovered:**  
  Running `vitest run` automatically read `vite.config.js` and searched `client/` instead of the repository root, exiting with `No test files found, exiting with code 1`.
- **Correction Made:**  
  Created `vitest.config.js` explicitly scoping `test.include` to `['tests/**/*.test.js']` and updated `package.json` `"test"` to `"vitest run --config vitest.config.js"`.
- **Verification Performed:**  
  Ran `npm test` and verified Vitest discovered and executed `tests/api.test.js` cleanly.
- **Git Commit:** `2f07e23`

---

## Entry 4 — Neon PostgreSQL `P2028` Timeout Under 100 Simultaneous Requests (`FOR UPDATE` Contention)
- **Date:** 2026-12-04
- **Actual AI Prompt Used:**  
  *"no data base connected"* -> Option `1` (provisions Neon PostgreSQL project, Prisma schema with numbered seats `A1`, `A2`, ..., and runs Phase 3 concurrency tests against Neon `test` branch).
- **AI Output:**  
  In the first PostgreSQL implementation of `placeHold` (`src/services/holdService.js`), every hold acquired `SELECT ... FROM concerts WHERE id = $1 FOR UPDATE` on the parent concert row before selecting seats.
- **Error or Limitation Discovered:**  
  When running `Concurrency #2` (100 simultaneous hold requests against the Neon PostgreSQL `test` branch over WAN), serializing all 100 transactions behind a single `FOR UPDATE` row lock on `concerts` caused 87 requests to exceed Prisma's `15000ms` transaction timeout (`PrismaClientKnownRequestError` `P2028: Unable to start a transaction in the given time`), yielding `10` x `201`, `3` x `409`, and `87` x `500` instead of `90` x `409`.
- **Correction Made:**  
  1. Changed the parent concert lock in `src/services/holdService.js` from `FOR UPDATE` to `FOR SHARE` (prevents concert deletion while allowing parallel seat holds).
  2. For `quantity` auto-pick holds, locked available seat rows directly with `FOR UPDATE OF s SKIP LOCKED` (while keeping deterministic `ORDER BY id ASC FOR UPDATE` for explicit `seatIds`/`seatCodes`).
  3. Increased `runInTx` `maxWait`/`timeout` to `30000ms` in `src/db/prisma.js` and configured `tests/api.test.js` to use Neon's `-pooler` endpoint with `connection_limit=25`.
- **Verification Performed:**  
  Re-ran `npm test` against the Neon `test` branch: `Concurrency #2` completed in `8.28s` with `10` x `201`, `90` x `409`, `0` oversell, and `doubleAllocatedSeats === 0` (`8 / 8` tests passing in `tests/api.test.js`).
- **Git Commit:** `2f07e23`

---

## Entry 5 — Numbered Seat Integrity, Idempotency Payload Conflicts & Inventory Reconciliation
- **Date:** 2026-12-04
- **Actual AI Prompt Used:**  
  *"The application must support individual numbered seats such as A1, A2, A3, B1, B2 and B3 ... G3 Idempotent booking confirmation ... G4 Ownership and authorization ... G5 Inventory reconciliation."*
- **AI Output:**  
  Replaced quantity-only inventory with normalized `seats`, `hold_seats`, `booking_seats`, and `idempotency_records` tables in `prisma/schema.prisma`, plus custom PostgreSQL `CHECK` constraints and partial unique indexes (`uq_active_hold_seat`, `uq_active_booking_seat`) in `prisma/migrations/20261204095554_init/migration.sql`.
- **Error or Limitation Discovered:**  
  Checking only `(user_id, idempotency_key)` and `hold_id` would not catch a caller reusing an existing key with a tampered request body; also, relying only on application queries without DB partial unique indexes could risk race bugs if raw SQL bypassed `placeHold`.
- **Correction Made:**  
  Added `request_hash` (`sha256` of normalized payload) comparison in `src/services/bookingService.js` returning `409 IDEMPOTENCY_KEY_CONFLICT` on payload mismatch, enforced partial unique indexes `WHERE is_active = true` on both `hold_seats(seat_id)` and `booking_seats(seat_id)`, and implemented `reconcileConcert` (`GET /api/events/:id/reconcile`) checking `doubleAllocatedSeats === 0` and exact seat totals.
- **Verification Performed:**  
  Verified by `Concurrency #4/#5/#6`, `Concurrency #10` (halfway failure rollback + partial unique index rejection), and `Security & Inventory` tests in `tests/api.test.js` (`8 / 8` passing against Neon PostgreSQL at commit `2f07e23`).
- **Git Commit:** `2f07e23`

---

## Entry 6 — ConcertBooking Brand Restoration, JWT Revocation, Organiser Delete & Countdown Calibration
- **Date:** 2026-12-04
- **Actual AI Prompt Used:**  
  *"Improve my existing ConcertBooking application ... Keep the name ConcertBooking everywhere. Do not rename it to SeatFort or any other name ... Live website: https://pravalika1020.github.io/Concert-Booking/"*
- **AI Output & Audit Findings:**  
  Audited the repository (`git log` up to `2d3ba67`) and live URL, finding leftover branding from a prior rename draft (`sf_token`, `SF-` booking references, demo emails), stateless JWT logout without server-side revocation, missing `DELETE /api/events/:id` endpoint/UI control, client-only `Date.now()` countdown drift on `HoldCheckoutPage.jsx` / `MyBookingsPage.jsx`, unfiltered SSE reloads on `SeatSelectionPage.jsx`, and a static `.github/workflows/static.yml` GitHub Pages deployment (`path: '.'`) serving an obsolete root `index.html` without the Express backend or Vite `dist/`.
- **Error or Limitation Discovered:**  
  During test expansion, `confirmHold` correctly returned HTTP `409 HOLD_EXPIRED` (matching the rest of the API) rather than `410`, and raw SQL test setup for `holds` needed explicit Prisma UUID/`updated_at` defaults via `tx.hold.create` to test mid-transaction rollbacks reliably.
- **Correction Made:**  
  1. Restored **ConcertBooking** (*"Book Your Seat. Experience the Moment."*), `cb_token` cookie, `CB-` booking references, and `@concertbooking.live` demo accounts across backend, frontend, `package.json`, `docker-compose.yml`, and docs (`prisma/seed.js` migrates legacy demo rows without deleting existing Neon `main` concerts).
  2. Added `RevokedToken` (`revoked_tokens`) migration `20261204132326_add_revoked_tokens` and `jti` checks in `src/middleware/auth.js` so `POST /api/auth/logout` invalidates active JWTs immediately.
  3. Added `deleteConcert` (`DELETE /api/events/:id` guarded by organiser ownership and `409` active hold/booking protection), `serverTime` in `GET /api/holds/:id` & `GET /api/bookings/me`, `VITE_API_BASE_URL` support in `client/src/api.js`, and `concertId`-filtered SSE updates in `SeatSelectionPage.jsx` and `ConcertDetailPage.jsx`.
- **Verification Performed:**  
  Ran `npm run lint` (`23` JS files passed), `npm run build` (`vite build`, `2229` modules in `4.62s`), and `npm test` against Neon PostgreSQL `test` branch: **`9 / 9` tests passed** in `76.42s`.
- **Git Commit:** `f9c4273`

---

## Entry 7 — GitHub Pages Styling Fix, Vercel `STATIC_BUILD_NO_OUT_DIR` & `EXIT 127`, and Live Deployment
- **Date:** 2026-12-04
- **Actual AI Prompts Used:**  
  *"My existing ConcertBooking application works locally ... However, the GitHub Pages deployment displays unstyled HTML ... Fix the Vercel STATIC_BUILD_NO_OUT_DIR error ... Deploy the frontend to Vercel immediately ... Test the homepage, login, events, seat availability and booking flow."*
- **AI Output & Errors Discovered:**  
  1. **GitHub Pages Styling Issue:** `.github/workflows/static.yml` previously uploaded raw `path: '.'` instead of building the Vite app, serving the obsolete root `index.html` (whose `/styles.css` & `/app.js` 404'd on `/Concert-Booking/`), while `vite.config.js` lacked `base` subpath support and `App.jsx` lacked `<BrowserRouter basename={...}>` + `404.html`.
  2. **Vercel Build Output Issue (`STATIC_BUILD_NO_OUT_DIR`):** Inspecting failed Vercel deployment `dpl_5q9rxXkXjmKd172NRRVhMgWdmCep` showed `vite.config.js` (`root: 'client'`, `outDir: '../dist'`) emitted `dist/` at the repo root while Vercel's Vite preset searched relative to `root: 'client'` (`client/dist`) and errored with `STATIC_BUILD_NO_OUT_DIR`.
  3. **Vercel `EXIT 127` Build Error:** Deployment `dpl_3ZDwszaL1q5swCE5TrNArSDkEy5m` failed with `sh: line 1: vite: command not found` because setting `NODE_ENV=production` caused Vercel's `npm install` to omit `devDependencies` (`vite`, `tailwindcss`, `prisma`).
- **Correction Made:**  
  1. **GitHub Pages Fix:** Added `base: process.env.VITE_BASE_PATH || '/'` in `vite.config.js`, `<BrowserRouter basename={import.meta.env.BASE_URL}>` in `client/src/App.jsx`, Bearer + `SameSite=None; Secure` production cookie support (`src/middleware/auth.js`, `client/src/api.js`), and updated `.github/workflows/static.yml` to run `npm ci`, build `dist/` with `VITE_BASE_PATH=/Concert-Booking/`, copy `dist/index.html` to `dist/404.html`, and upload `dist/`.
  2. **Vercel Build & Full-Stack Fix:** Added `vercel.json` with `"installCommand": "npm install --include=dev"`, `"buildCommand": "npx prisma generate && npm run build"`, `"outputDirectory": "dist"`, and `/api/(.*)` -> `api/index.js` + SPA rewrites; updated Vercel project `concert-booking-client` settings (`rootDirectory: null`, `outputDirectory: "dist"`, `ssoProtection: null`) with encrypted Neon/JWT env vars.
  3. **Serverless Adapter:** Added `api/index.js` (`sweeperIntervalMs: 0`) and `binaryTargets = ["native", "rhel-openssl-3.0.x"]` in `prisma/schema.prisma`, updating `/api/events/stream` to end cleanly after sending `retry: 4000` when `process.env.VERCEL` is set.
- **Verification Performed:**  
  - `npm run lint`: `24` JS files passed; `npm run build`: `vite build` built `2,229` modules in `3.52s`; `npm test` against Neon `test` branch: **`9 / 9` tests passed** in `89.97s`.
  - GitHub Pages (`https://pravalika1020.github.io/Concert-Booking/`) returned `200` with `/Concert-Booking/assets/index-ptyDbT51.js`.
  - Vercel production deployment (`dpl_DegRVXoD6sFSvJyYiesmCZUod9zA` and `dpl_6sWYnCvrw2XP1tJuWBm4iWcB3ky8`) reached `READY` at `https://concert-booking-client.vercel.app/`; live HTTP E2E checks verified `/`, `/assets/*.css`, `/assets/*.js`, `/concerts`, `/api/health`, `/api/events` (`4` concerts + `200` poster URLs), login, hold `A1`, idempotent confirm (`CB-F1470A44`), and cancel cleanup (`200`). Automated browser UI click testing was not completed locally due to unavailable Chrome DevTools remote debugging.
- **Git Commits:** `f9c4273`, `9e7a1cd`, `87253f3`
