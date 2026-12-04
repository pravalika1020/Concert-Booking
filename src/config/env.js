import 'dotenv/config';

export function getEnv() {
  return {
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || '127.0.0.1',
    databaseUrl: process.env.DATABASE_URL || '',
    jwtSecret:
      process.env.JWT_SECRET || 'concert-booking-dev-jwt-secret-change-in-production',
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX || 30),
    defaultHoldTtlSeconds: Number(process.env.DEFAULT_HOLD_TTL_SECONDS || 120),
    nodeEnv: process.env.NODE_ENV || 'development',
  };
}
