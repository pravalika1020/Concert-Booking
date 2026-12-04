import { Router } from 'express';
import { validateBody } from '../middleware/validate.js';
import { createConcertSchema, createHoldSchema, updateConcertSchema } from '../validation/schemas.js';
import {
  createConcert,
  deleteConcert,
  getConcertAvailability,
  getConcertById,
  getOrganizerDashboard,
  listConcerts,
  reconcileConcert,
  updateConcert,
} from '../services/concertService.js';
import { placeHold } from '../services/holdService.js';

export function createConcertRouter({
  prisma,
  optionalAuthMiddleware,
  requireAuthMiddleware,
  requireOrganizerMiddleware,
  broadcastInventoryUpdate,
  sseClients,
}) {
  const router = Router();

  router.get('/stream', requireAuthMiddleware, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`retry: 4000\nevent: connected\ndata: ${JSON.stringify({ serverTime: Date.now() })}\n\n`);

    if (process.env.VERCEL) {
      res.end();
      return;
    }

    sseClients.add(res);

    const heartbeat = setInterval(() => {
      res.write(`: keepalive ${Date.now()}\n\n`);
    }, 20_000);
    heartbeat.unref();

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  router.get('/organizer/summary', requireAuthMiddleware, requireOrganizerMiddleware, async (req, res) => {
    const summary = await getOrganizerDashboard(prisma, req.user.id);
    res.json(summary);
  });

  router.get('/', optionalAuthMiddleware, async (req, res) => {
    const concerts = await listConcerts(prisma, {
      q: String(req.query.q || ''),
      category: String(req.query.category || ''),
      location: String(req.query.location || ''),
      sort: String(req.query.sort || 'date_asc'),
    });
    res.json({ events: concerts, concerts, serverTime: new Date() });
  });

  router.post(
    '/',
    requireAuthMiddleware,
    requireOrganizerMiddleware,
    validateBody(createConcertSchema),
    async (req, res) => {
      const concert = await createConcert(prisma, req.user.id, req.validatedBody);
      broadcastInventoryUpdate('concert_created', concert.id);
      res.status(201).json({ event: concert, concert });
    }
  );

  router.get('/:id', optionalAuthMiddleware, async (req, res) => {
    const concert = await getConcertById(prisma, req.params.id);
    res.json({ event: concert, concert, serverTime: new Date() });
  });

  const handleUpdate = async (req, res) => {
    const concert = await updateConcert(prisma, req.user.id, req.params.id, req.validatedBody);
    broadcastInventoryUpdate('concert_updated', concert.id);
    res.json({ event: concert, concert });
  };

  router.put(
    '/:id',
    requireAuthMiddleware,
    requireOrganizerMiddleware,
    validateBody(updateConcertSchema),
    handleUpdate
  );
  router.patch(
    '/:id',
    requireAuthMiddleware,
    requireOrganizerMiddleware,
    validateBody(updateConcertSchema),
    handleUpdate
  );

  router.delete('/:id', requireAuthMiddleware, requireOrganizerMiddleware, async (req, res) => {
    const result = await deleteConcert(prisma, req.user.id, req.params.id);
    broadcastInventoryUpdate('concert_deleted', req.params.id);
    res.json({ ok: true, ...result });
  });

  router.get('/:id/availability', optionalAuthMiddleware, async (req, res) => {
    const data = await getConcertAvailability(prisma, req.params.id, req.user?.id || null);
    res.json(data);
  });

  router.get('/:id/reconcile', requireAuthMiddleware, async (req, res) => {
    const reconciliation = await reconcileConcert(prisma, req.params.id);
    res.json(reconciliation);
  });

  router.post('/:id/holds', requireAuthMiddleware, validateBody(createHoldSchema), async (req, res) => {
    const result = await placeHold(prisma, req.user.id, req.params.id, req.validatedBody);
    broadcastInventoryUpdate('hold_created', req.params.id);
    res.status(201).json(result);
  });

  return router;
}
