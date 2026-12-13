import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';

/**
 * Prisma caches connections on the module instance, but dev servers reload
 * modules on every edit. Without a global handle that reload opens a fresh
 * pool each time until Postgres refuses new connections.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
