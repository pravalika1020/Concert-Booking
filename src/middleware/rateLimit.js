import rateLimit from 'express-rate-limit';

export function createAuthRateLimiter(maxAttempts = 30) {
  if (maxAttempts <= 0) {
    return (_req, _res, next) => next();
  }
  return rateLimit({
    windowMs: 60 * 1000,
    max: maxAttempts,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many authentication attempts. Please try again shortly.',
        code: 'RATE_LIMITED',
      });
    },
  });
}
