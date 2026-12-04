import { Router } from 'express';
import { cancelHold, getHoldById } from '../services/holdService.js';
import { confirmHold } from '../services/bookingService.js';

export function createHoldRouter({ prisma, requireAuthMiddleware, broadcastInventoryUpdate }) {
  const router = Router();

  router.get('/:id', requireAuthMiddleware, async (req, res) => {
    const data = await getHoldById(prisma, req.user.id, req.params.id);
    res.json(data);
  });

  router.post('/:id/confirm', requireAuthMiddleware, async (req, res) => {
    const idempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
    const outcome = await confirmHold(prisma, req.user.id, req.params.id, {
      idempotencyKey,
      payload: req.body || {},
    });
    if (!outcome.replayed) {
      broadcastInventoryUpdate('booking_confirmed', outcome.body.booking.concertId);
    }
    res.setHeader('Idempotent-Replayed', outcome.replayed ? 'true' : 'false');
    res.status(outcome.statusCode).json(outcome.body);
  });

  const handleCancel = async (req, res) => {
    const result = await cancelHold(prisma, req.user.id, req.params.id);
    broadcastInventoryUpdate('hold_cancelled', result.hold.concertId);
    res.json(result);
  };

  router.delete('/:id', requireAuthMiddleware, handleCancel);
  router.post('/:id/cancel', requireAuthMiddleware, handleCancel);

  return router;
}
