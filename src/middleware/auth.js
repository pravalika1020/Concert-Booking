import jwt from 'jsonwebtoken';
import { AppError } from './errorHandler.js';

const COOKIE_NAME = 'cb_token';
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string') {
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k === COOKIE_NAME && v) {
        return decodeURIComponent(v);
      }
    }
  }
  return null;
}

export async function resolveUserFromRequest(prisma, req, jwtSecret) {
  const token = extractToken(req);
  if (!token) return null;

  let payload;
  try {
    payload = jwt.verify(token, jwtSecret);
  } catch {
    return null;
  }

  if (!payload || typeof payload !== 'object' || !payload.sub) {
    return null;
  }

  // Always derive identity from authoritative database row, never trust token claims alone
  const user = await prisma.user.findUnique({
    where: { id: String(payload.sub) },
    select: { id: true, email: true, name: true, role: true, createdAt: true },
  });

  return user || null;
}

export function attachOptionalUser(prisma, jwtSecret) {
  return async (req, _res, next) => {
    req.user = await resolveUserFromRequest(prisma, req, jwtSecret);
    next();
  };
}

export function requireAuth(prisma, jwtSecret) {
  return async (req, _res, next) => {
    const user = await resolveUserFromRequest(prisma, req, jwtSecret);
    if (!user) {
      return next(new AppError(401, 'Authentication required. Please sign in.', 'UNAUTHORIZED'));
    }
    req.user = user;
    return next();
  };
}

export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'Authentication required. Please sign in.', 'UNAUTHORIZED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          `Forbidden: requires ${allowedRoles.join(' or ')} role.`,
          'FORBIDDEN_ROLE'
        )
      );
    }
    return next();
  };
}

export function buildAuthCookie(token, isProd = false) {
  const secure = isProd ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure}`;
}

export function clearAuthCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
