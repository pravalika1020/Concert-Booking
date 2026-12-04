import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import {
  AppError,
  buildSessionCookie,
  clearSessionCookie,
  deleteSession,
  getAuthenticatedUser,
  loginUser,
  signupUser,
} from './auth.js';
import {
  cancelBooking,
  cancelHold,
  confirmHold,
  createEvent,
  getEvent,
  listEvents,
  listUserBookingsAndHolds,
  placeHold,
  reconcileEvent,
  sweepExpiredHolds,
} from './bookingService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function seedDemoData(db) {
  const existingEvents = db.prepare('SELECT COUNT(*) AS cnt FROM events').get();
  if (existingEvents.cnt > 0) return;

  const demoEmail = 'organizer@stagepass.live';
  let organizer = db.prepare('SELECT id FROM users WHERE email = ?').get(demoEmail);
  if (!organizer) {
    const res = signupUser(db, {
      email: demoEmail,
      name: 'StagePass Box Office',
      password: 'password123',
    });
    organizer = res.user;
  }

  const samples = [
    {
      name: 'Midnight Neon — Synthwave Arena Tour',
      venue: 'Beacon Amphitheater, Main Floor',
      startsAt: '2026-12-18 20:00',
      description: 'Full analog synth light show with limited pit capacity.',
      capacity: 40,
    },
    {
      name: 'The Velvet Room — Unplugged Acoustic Set',
      venue: 'Velvet Jazz Lounge, Downtown',
      startsAt: '2026-12-20 21:30',
      description: 'Intimate 12-seat candlelit listening room session.',
      capacity: 12,
    },
    {
      name: 'Philharmonic No. 9 — Winter Gala',
      venue: 'Grand Symphony Hall',
      startsAt: '2026-12-24 19:00',
      description: 'Orchestral performance with reserved balcony seating.',
      capacity: 120,
    },
    {
      name: 'Soundcheck VIP Pass — Backstage Rehearsal',
      venue: 'Studio B, Soundstage West',
      startsAt: '2026-12-28 17:00',
      description: 'Ultra-limited 5-seat soundcheck access before doors open.',
      capacity: 5,
    },
  ];

  const baseTime = Date.now();
  samples.forEach((ev, idx) => {
    createEvent(db, organizer.id, ev, baseTime - (samples.length - idx) * 1000);
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;
  const MAX_BYTES = 1024 * 256;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BYTES) {
      throw new AppError(413, 'Request body too large.', 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }

  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError(400, 'Invalid JSON request body.', 'INVALID_JSON');
  }
}

function serveStaticFile(res, urlPath) {
  let relPath = urlPath === '/' ? '/index.html' : urlPath;
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }

  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=60',
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

export function createApp({
  dbPath = path.resolve(process.cwd(), 'data', 'concert-booking.sqlite'),
  seedDemo = true,
  sweeperIntervalMs = 1000,
} = {}) {
  const db = openDatabase(dbPath);
  if (seedDemo) {
    seedDemoData(db);
  }

  let sweeperTimer = null;
  if (sweeperIntervalMs > 0) {
    sweeperTimer = setInterval(() => {
      try {
        sweepExpiredHolds(db, Date.now());
      } catch (err) {
        console.error('Background hold sweeper error:', err);
      }
    }, sweeperIntervalMs);
    sweeperTimer.unref();
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (pathname.startsWith('/api/')) {
        await handleApiRequest({ db, req, res, method, pathname });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        if (serveStaticFile(res, pathname)) return;
        // SPA fallback to index.html for clean routes
        if (!pathname.includes('.') && serveStaticFile(res, '/index.html')) return;
      }

      sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof AppError) {
        sendJson(res, err.status, { error: err.message, code: err.code });
        return;
      }
      console.error('Unhandled request error:', err);
      sendJson(res, 500, { error: 'Internal server error.' });
    }
  });

  function close() {
    if (sweeperTimer) clearInterval(sweeperTimer);
    return new Promise((resolve) => {
      server.close(() => {
        try {
          db.close();
        } catch {
          // Ignore already closed
        }
        resolve();
      });
    });
  }

  return { server, db, close };
}

async function handleApiRequest({ db, req, res, method, pathname }) {
  const now = Date.now();

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, now });
  }

  // Auth endpoints
  if (method === 'POST' && pathname === '/api/auth/signup') {
    const body = await readJsonBody(req);
    const result = signupUser(db, body, now);
    return sendJson(
      res,
      201,
      { user: result.user, token: result.token },
      { 'Set-Cookie': buildSessionCookie(result.token) }
    );
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody(req);
    const result = loginUser(db, body, now);
    return sendJson(
      res,
      200,
      { user: result.user, token: result.token },
      { 'Set-Cookie': buildSessionCookie(result.token) }
    );
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const user = getAuthenticatedUser(db, req, now);
    if (user?.token) {
      deleteSession(db, user.token);
    }
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
  }

  // All remaining routes require an authenticated user
  const user = getAuthenticatedUser(db, req, now);
  if (!user) {
    throw new AppError(401, 'Authentication required. Please sign in.', 'UNAUTHORIZED');
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    return sendJson(res, 200, {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.createdAt,
      },
    });
  }

  // Events
  if (method === 'GET' && pathname === '/api/events') {
    const events = listEvents(db, now);
    return sendJson(res, 200, { events, serverTime: now });
  }

  if (method === 'POST' && pathname === '/api/events') {
    const body = await readJsonBody(req);
    const event = createEvent(db, user.id, body, now);
    return sendJson(res, 201, { event });
  }

  let match;
  if (method === 'GET' && (match = pathname.match(/^\/api\/events\/([^/]+)$/))) {
    const event = getEvent(db, decodeURIComponent(match[1]), now);
    return sendJson(res, 200, { event, serverTime: now });
  }

  if (method === 'GET' && (match = pathname.match(/^\/api\/events\/([^/]+)\/reconcile$/))) {
    const reconciliation = reconcileEvent(db, decodeURIComponent(match[1]), now);
    return sendJson(res, 200, reconciliation);
  }

  // Holds
  if (method === 'POST' && (match = pathname.match(/^\/api\/events\/([^/]+)\/holds$/))) {
    const body = await readJsonBody(req);
    const result = placeHold(
      db,
      user.id,
      {
        eventId: decodeURIComponent(match[1]),
        quantity: body.quantity,
        ttlSeconds: body.ttlSeconds,
      },
      now
    );
    return sendJson(res, 201, result);
  }

  if (method === 'POST' && pathname === '/api/holds') {
    const body = await readJsonBody(req);
    const result = placeHold(
      db,
      user.id,
      {
        eventId: body.eventId,
        quantity: body.quantity,
        ttlSeconds: body.ttlSeconds,
      },
      now
    );
    return sendJson(res, 201, result);
  }

  if (method === 'POST' && (match = pathname.match(/^\/api\/holds\/([^/]+)\/confirm$/))) {
    const body = await readJsonBody(req);
    const idempotencyKey = req.headers['idempotency-key'] || body.idempotencyKey;
    const outcome = confirmHold(
      db,
      user.id,
      {
        holdId: decodeURIComponent(match[1]),
        idempotencyKey,
      },
      now
    );
    return sendJson(res, outcome.statusCode, outcome.body, {
      'Idempotent-Replayed': outcome.replayed ? 'true' : 'false',
    });
  }

  if (
    (method === 'POST' && (match = pathname.match(/^\/api\/holds\/([^/]+)\/cancel$/))) ||
    (method === 'DELETE' && (match = pathname.match(/^\/api\/holds\/([^/]+)$/)))
  ) {
    const result = cancelHold(db, user.id, decodeURIComponent(match[1]), now);
    return sendJson(res, 200, result);
  }

  // My bookings & holds
  if (method === 'GET' && (pathname === '/api/me/bookings' || pathname === '/api/bookings')) {
    const data = listUserBookingsAndHolds(db, user.id, now);
    return sendJson(res, 200, { ...data, serverTime: now });
  }

  if (
    (method === 'POST' && (match = pathname.match(/^\/api\/bookings\/([^/]+)\/cancel$/))) ||
    (method === 'DELETE' && (match = pathname.match(/^\/api\/bookings\/([^/]+)$/)))
  ) {
    const result = cancelBooking(db, user.id, decodeURIComponent(match[1]), now);
    return sendJson(res, 200, result);
  }

  throw new AppError(404, 'API endpoint not found.', 'NOT_FOUND');
}

// Start server when run directly
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const app = createApp({
    dbPath: process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'concert-booking.sqlite'),
    seedDemo: process.env.SEED_DEMO !== '0',
  });

  app.server.listen(port, host, () => {
    console.log(`StagePass Concert Booking listening on http://${host}:${port}`);
  });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
