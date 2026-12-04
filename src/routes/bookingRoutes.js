import { Router } from 'express';
import { cancelBooking, getBookingById, listMyBookings } from '../services/bookingService.js';

export function createBookingRouter({ prisma, requireAuthMiddleware, broadcastInventoryUpdate }) {
  const router = Router();

  router.get('/me', requireAuthMiddleware, async (req, res) => {
    const data = await listMyBookings(prisma, req.user.id);
    res.json({ ...data, serverTime: new Date() });
  });

  router.get('/:id', requireAuthMiddleware, async (req, res) => {
    const data = await getBookingById(prisma, req.user.id, req.params.id);
    res.json(data);
  });

  const handleCancel = async (req, res) => {
    const result = await cancelBooking(prisma, req.user.id, req.params.id);
    broadcastInventoryUpdate('booking_cancelled', result.booking.concertId);
    res.json(result);
  };

  router.delete('/:id', requireAuthMiddleware, handleCancel);
  router.post('/:id/cancel', requireAuthMiddleware, handleCancel);

  return router;
}
