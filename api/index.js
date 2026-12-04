import { createApp } from '../src/app.js';

let cached = globalThis.__concertBookingServerlessApp;

export default function handler(req, res) {
  if (!cached) {
    cached = createApp({
      sweeperIntervalMs: 0,
      serveStatic: false,
    });
    globalThis.__concertBookingServerlessApp = cached;
  }
  return cached.app(req, res);
}
