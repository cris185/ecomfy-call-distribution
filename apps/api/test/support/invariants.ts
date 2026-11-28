import type { PrismaClient } from '@prisma/client';
import { expect } from 'vitest';

/**
 * The properties that must hold after any interleaving, checked straight in SQL so they
 * do not depend on the code under test.
 */
export async function expectConsistent(prisma: PrismaClient): Promise<void> {
  const doubleAccepted = await prisma.$queryRaw<Array<{ call_id: string }>>`
    SELECT call_id FROM call_offers WHERE status = 'ACCEPTED' GROUP BY call_id HAVING count(*) > 1`;
  expect(doubleAccepted, 'a call with more than one accepted offer').toEqual([]);

  const doubleBooked = await prisma.$queryRaw<Array<{ winner_agent_id: string }>>`
    SELECT winner_agent_id FROM calls WHERE status IN ('ASSIGNED', 'CONNECTED')
    GROUP BY winner_agent_id HAVING count(*) > 1`;
  expect(doubleBooked, 'an agent on two live calls').toEqual([]);

  const winnerMismatch = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT c.id FROM calls c
    LEFT JOIN call_offers o ON o.call_id = c.id AND o.status = 'ACCEPTED'
    WHERE c.winner_agent_id IS NOT NULL AND (o.agent_id IS NULL OR o.agent_id <> c.winner_agent_id)`;
  expect(winnerMismatch, 'a winner without their accepted offer').toEqual([]);

  const takenWithoutWinner = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM calls WHERE status IN ('ASSIGNED', 'CONNECTED') AND winner_agent_id IS NULL`;
  expect(takenWithoutWinner, 'a live call without a winner').toEqual([]);

  const liveAgentNotBusy = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT c.id FROM calls c JOIN agents a ON a.id = c.winner_agent_id
    WHERE c.status IN ('ASSIGNED', 'CONNECTED') AND a.status <> 'BUSY'`;
  expect(liveAgentNotBusy, 'an agent on a live call who is not BUSY').toEqual([]);

  const ringingTwice = await prisma.$queryRaw<Array<{ agent_id: string }>>`
    SELECT agent_id FROM call_offers WHERE status = 'PENDING' GROUP BY agent_id HAVING count(*) > 1`;
  expect(ringingTwice, 'an agent ringing for two calls').toEqual([]);
}
