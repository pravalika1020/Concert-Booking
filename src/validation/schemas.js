import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(200),
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80),
  password: z
    .string()
    .min(6, 'Password must be at least 6 characters.')
    .max(128, 'Password cannot exceed 128 characters.'),
  role: z.enum(['attendee', 'organizer']).optional().default('attendee'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

export const createConcertSchema = z.object({
  name: z.string().trim().min(2, 'Concert name is required.').max(140),
  artist: z.string().trim().min(2, 'Artist name is required.').max(120),
  category: z.string().trim().min(2, 'Category is required.').max(60),
  venue: z.string().trim().min(2, 'Venue is required.').max(140),
  location: z.string().trim().min(2, 'City/location is required.').max(120),
  posterUrl: z.string().trim().max(500).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
  startsAt: z.string().trim().min(4, 'Event date and time is required.'),
  ticketPriceCents: z.coerce
    .number()
    .int('Ticket price must be an integer in cents.')
    .min(0, 'Ticket price cannot be negative.')
    .max(10_000_000),
  totalCapacity: z.coerce
    .number()
    .int('Capacity must be a whole number.')
    .min(1, 'Capacity must be at least 1.')
    .max(500, 'Maximum 500 numbered seats per concert.'),
  seatsPerRow: z.coerce.number().int().min(2).max(20).optional().default(10),
});

export const updateConcertSchema = z
  .object({
    name: z.string().trim().min(2).max(140).optional(),
    artist: z.string().trim().min(2).max(120).optional(),
    category: z.string().trim().min(2).max(60).optional(),
    venue: z.string().trim().min(2).max(140).optional(),
    location: z.string().trim().min(2).max(120).optional(),
    posterUrl: z.string().trim().max(500).optional(),
    description: z.string().trim().max(1000).optional(),
    startsAt: z.string().trim().min(4).optional(),
    ticketPriceCents: z.coerce.number().int().min(0).max(10_000_000).optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: 'Provide at least one field to update.',
  });

export const createHoldSchema = z
  .object({
    seatIds: z.array(z.string().uuid('Invalid seat ID format.')).min(1).max(20).optional(),
    seatCodes: z.array(z.string().trim().min(2).max(10)).min(1).max(20).optional(),
    quantity: z.coerce.number().int().min(1).max(20).optional(),
    ttlSeconds: z.coerce.number().int().min(1).max(3600).optional().default(120),
  })
  .refine((d) => Boolean(d.seatIds?.length || d.seatCodes?.length || d.quantity), {
    message: 'Select at least one seat (seatIds, seatCodes, or quantity).',
  });
