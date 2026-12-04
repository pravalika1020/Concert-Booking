import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AppError } from '../middleware/errorHandler.js';

const TOKEN_EXPIRES_IN = '7d';

export async function registerUser(prisma, { email, name, password, role }, jwtSecret) {
  const cleanEmail = email.toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { email: cleanEmail },
    select: { id: true },
  });
  if (existing) {
    throw new AppError(409, 'An account with this email already exists.', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: {
      email: cleanEmail,
      name,
      role,
      passwordHash,
    },
    select: { id: true, email: true, name: true, role: true, createdAt: true },
  });

  const token = signUserJwt(user, jwtSecret);
  return { user, token };
}

export async function loginUser(prisma, { email, password }, jwtSecret) {
  const cleanEmail = email.toLowerCase();
  const row = await prisma.user.findUnique({
    where: { email: cleanEmail },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      passwordHash: true,
      createdAt: true,
    },
  });

  if (!row) {
    throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
  }

  const valid = await bcrypt.compare(password, row.passwordHash);
  if (!valid) {
    throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
  }

  const user = {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.createdAt,
  };

  const token = signUserJwt(user, jwtSecret);
  return { user, token };
}

export function signUserJwt(user, jwtSecret) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    jwtSecret,
    { expiresIn: TOKEN_EXPIRES_IN }
  );
}
