import { PrismaClient } from '@prisma/client';

export function createPrismaClient(databaseUrl = process.env.DATABASE_URL) {
  return new PrismaClient({
    ...(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : {}),
  });
}

export async function runInTx(prisma, fn) {
  return prisma.$transaction(fn, {
    maxWait: 30000,
    timeout: 30000,
  });
}
