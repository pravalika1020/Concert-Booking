import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { generateSeatSpecs } from '../src/services/seatLayout.js';

const prisma = new PrismaClient();

const SAMPLE_CONCERTS = [
  {
    name: 'Midnight Neon — Synthwave World Tour',
    artist: 'Klara Vance & The Analog Collective',
    category: 'Electronic',
    venue: 'Beacon Amphitheater',
    location: 'Mumbai',
    posterUrl:
      'https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?auto=format&fit=crop&w=1000&q=80',
    description:
      'An audiovisual synthwave arena experience featuring custom laser choreography, live modular synthesizers, and reserved floor seating.',
    startsAt: '2026-12-18T20:00:00+05:30',
    ticketPriceCents: 249900,
    totalCapacity: 40,
    seatsPerRow: 10,
  },
  {
    name: 'The Velvet Room — Candlelight Acoustic Sessions',
    artist: 'Aarav Mehta Trio',
    category: 'Acoustic & Jazz',
    venue: 'Velvet Jazz Lounge',
    location: 'Bengaluru',
    posterUrl:
      'https://images.unsplash.com/photo-1511192336575-5a79af67a629?auto=format&fit=crop&w=1000&q=80',
    description:
      'Intimate 20-seat unplugged performance with upright bass, grand piano, and acoustic guitar under warm candlelight.',
    startsAt: '2026-12-20T21:00:00+05:30',
    ticketPriceCents: 189900,
    totalCapacity: 20,
    seatsPerRow: 5,
  },
  {
    name: 'Philharmonic No. 9 — Winter Gala',
    artist: 'National Chamber Orchestra',
    category: 'Classical',
    venue: 'Grand Symphony Hall',
    location: 'New Delhi',
    posterUrl:
      'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1000&q=80',
    description:
      'Full 60-piece orchestral gala performing winter symphonies in an acoustically tuned concert hall.',
    startsAt: '2026-12-24T19:00:00+05:30',
    ticketPriceCents: 320000,
    totalCapacity: 50,
    seatsPerRow: 10,
  },
  {
    name: 'Indie Underground — Rooftop Live',
    artist: 'Paper Lanterns',
    category: 'Indie Rock',
    venue: 'Skyline Terrace Stage',
    location: 'Hyderabad',
    posterUrl:
      'https://images.unsplash.com/photo-1459749411175-04bf5292ceea?auto=format&fit=crop&w=1000&q=80',
    description:
      'Open-air sunset concert featuring indie rock favorites with ultra-limited 12-seat VIP terrace passes.',
    startsAt: '2026-12-28T18:30:00+05:30',
    ticketPriceCents: 149900,
    totalCapacity: 12,
    seatsPerRow: 6,
  },
];

async function main() {
  const passwordHash = await bcrypt.hash('password123', 10);

  const organizer = await prisma.user.upsert({
    where: { email: 'organizer@concertbooking.live' },
    update: { name: 'ConcertBooking Box Office', role: 'organizer' },
    create: {
      email: 'organizer@concertbooking.live',
      name: 'ConcertBooking Box Office',
      role: 'organizer',
      passwordHash,
    },
  });

  await prisma.user.upsert({
    where: { email: 'alex@concertbooking.live' },
    update: { name: 'Alex Rivera', role: 'attendee' },
    create: {
      email: 'alex@concertbooking.live',
      name: 'Alex Rivera',
      role: 'attendee',
      passwordHash,
    },
  });

  const count = await prisma.concert.count();
  if (count === 0) {
    for (const sample of SAMPLE_CONCERTS) {
      const concert = await prisma.concert.create({
        data: {
          organizerId: organizer.id,
          name: sample.name,
          artist: sample.artist,
          category: sample.category,
          venue: sample.venue,
          location: sample.location,
          posterUrl: sample.posterUrl,
          description: sample.description,
          startsAt: new Date(sample.startsAt),
          ticketPriceCents: sample.ticketPriceCents,
          totalCapacity: sample.totalCapacity,
        },
      });
      await prisma.seat.createMany({
        data: generateSeatSpecs(
          concert.id,
          sample.totalCapacity,
          sample.ticketPriceCents,
          sample.seatsPerRow
        ),
      });
    }
    console.log(`Seeded ${SAMPLE_CONCERTS.length} concerts with numbered seats.`);
  } else {
    console.log(`Skipped concert seeding (${count} concerts already exist).`);
  }
}

main()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
