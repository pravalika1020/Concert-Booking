import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPrismaClient } from './db/prisma.js';
import { getEnv } from './config/env.js';
import { attachOptionalUser, requireAuth, requireRole } from './middleware/auth.js';
import { createAuthRateLimiter } from './middleware/rateLimit.js';
import { AppError, errorHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createConcertRouter } from './routes/concertRoutes.js';
import { createHoldRouter } from './routes/holdRoutes.js';
import { createBookingRouter } from './routes/bookingRoutes.js';
import { sweepExpiredHolds } from './services/expiryWorker.js';
import { listMyBookings } from './services/bookingService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

export function createApp(options = {}) {
  const env = getEnv();
  const databaseUrl = options.databaseUrl || env.databaseUrl;
  const jwtSecret = options.jwtSecret || env.jwtSecret;
  const authRateLimitMax =
    options.authRateLimitMax !== undefined ? options.authRateLimitMax : env.authRateLimitMax;
  const sweeperIntervalMs =
    options.sweeperIntervalMs !== undefined ? options.sweeperIntervalMs : 5000;
  const isProd = env.nodeEnv === 'production';

  const serveStatic = options.serveStatic !== undefined ? options.serveStatic : !process.env.VERCEL;
  const prisma = options.prisma || createPrismaClient(databaseUrl);

  const sseClients = new Set();
  function broadcastInventoryUpdate(reason, concertId = null) {
    if (sseClients.size === 0) return;
    const payload = JSON.stringify({ reason, concertId, serverTime: Date.now() });
    for (const res of sseClients) {
      res.write(`event: inventory\ndata: ${payload}\n\n`);
    }
  }

  let sweeperTimer = null;
  if (sweeperIntervalMs > 0) {
    sweeperTimer = setInterval(async () => {
      try {
        const expired = await sweepExpiredHolds(prisma);
        if (expired.length > 0) {
          broadcastInventoryUpdate('holds_expired');
        }
      } catch (err) {
        console.error('Background hold expiry worker error:', err);
      }
    }, sweeperIntervalMs);
    sweeperTimer.unref();
  }

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  const configuredOrigins = env.corsOrigin
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedOrigins = [
    ...new Set([
      ...configuredOrigins,
      'https://pravalika1020.github.io',
      'https://concert-booking-client-pravalika17.vercel.app',
    ]),
  ];
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  const optionalAuthMiddleware = attachOptionalUser(prisma, jwtSecret);
  const requireAuthMiddleware = requireAuth(prisma, jwtSecret);
  const requireOrganizerMiddleware = requireRole('organizer');
  const authRateLimit = createAuthRateLimiter(authRateLimitMax);

  app.get('/api/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, now: Date.now(), storage: 'postgresql' });
  });

  app.use(
    '/api/auth',
    createAuthRouter({
      prisma,
      jwtSecret,
      authRateLimit,
      requireAuthMiddleware,
      isProd,
    })
  );

  app.use(
    '/api/events',
    createConcertRouter({
      prisma,
      optionalAuthMiddleware,
      requireAuthMiddleware,
      requireOrganizerMiddleware,
      broadcastInventoryUpdate,
      sseClients,
    })
  );

  app.use(
    '/api/holds',
    createHoldRouter({
      prisma,
      requireAuthMiddleware,
      broadcastInventoryUpdate,
    })
  );

  app.use(
    '/api/bookings',
    createBookingRouter({
      prisma,
      requireAuthMiddleware,
      broadcastInventoryUpdate,
    })
  );

  // Alias for convenience
  app.get('/api/me/bookings', requireAuthMiddleware, async (req, res) => {
    const data = await listMyBookings(prisma, req.user.id);
    res.json(data);
  });

  app.use('/api', (_req, _res, next) => {
    next(new AppError(404, 'API endpoint not found.', 'NOT_FOUND'));
  });

  if (serveStatic && fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    app.use(
      express.static(DIST_DIR, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store');
          }
        },
      })
    );
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.use(errorHandler);

  async function close() {
    if (sweeperTimer) clearInterval(sweeperTimer);
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    if (app._httpServer) {
      await new Promise((resolve) => app._httpServer.close(resolve));
    }
    await prisma.$disconnect();
  }

  return { app, prisma, close };
}
