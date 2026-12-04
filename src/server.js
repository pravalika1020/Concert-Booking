import { createApp } from './app.js';
import { getEnv } from './config/env.js';

const env = getEnv();
const instance = createApp();

instance.app._httpServer = instance.app.listen(env.port, env.host, () => {
  console.log(`ConcertBooking API listening on http://${env.host}:${env.port}`);
});

const shutdown = async () => {
  await instance.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
