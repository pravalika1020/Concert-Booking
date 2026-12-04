import { Router } from 'express';
import { buildAuthCookie, clearAuthCookie } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { loginSchema, registerSchema } from '../validation/schemas.js';
import { loginUser, registerUser } from '../services/authService.js';

export function createAuthRouter({ prisma, jwtSecret, authRateLimit, requireAuthMiddleware, isProd }) {
  const router = Router();

  const handleRegister = async (req, res) => {
    const result = await registerUser(prisma, req.validatedBody, jwtSecret);
    res.setHeader('Set-Cookie', buildAuthCookie(result.token, isProd));
    res.status(201).json(result);
  };

  router.post('/register', authRateLimit, validateBody(registerSchema), handleRegister);
  router.post('/signup', authRateLimit, validateBody(registerSchema), handleRegister);

  router.post('/login', authRateLimit, validateBody(loginSchema), async (req, res) => {
    const result = await loginUser(prisma, req.validatedBody, jwtSecret);
    res.setHeader('Set-Cookie', buildAuthCookie(result.token, isProd));
    res.json(result);
  });

  router.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', clearAuthCookie());
    res.json({ ok: true });
  });

  router.get('/me', requireAuthMiddleware, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
