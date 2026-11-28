import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://ecomfy:ecomfy@localhost:5433/ecomfy_test?connection_limit=30';

let client: PrismaClient | null = null;

export function testPrisma(): PrismaClient {
  client ??= new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
  return client;
}

export async function truncateAll(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE call_events, call_offers, calls, agent_campaigns, agents, campaigns, provider_events RESTART IDENTITY CASCADE',
  );
}
