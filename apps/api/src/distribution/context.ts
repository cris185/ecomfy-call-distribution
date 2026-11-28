import { Prisma, type PrismaClient } from '@prisma/client';
import type { Clock } from '../clock';
import { Effects } from './effects';

export interface DistributionSettings {
  callAnswerTimeoutMs: number;
  wrapUpMs: number;
  reconnectGraceMs: number;
  /** How many agents ring at once for one call; 0 rings every eligible agent. */
  ringGroupSize: number;
}

export interface Ctx {
  prisma: PrismaClient;
  clock: Clock;
  settings: DistributionSettings;
}

export type Tx = Prisma.TransactionClient;

const callWithCampaign = Prisma.validator<Prisma.CallDefaultArgs>()({ include: { campaign: true } });
export type LockedCall = Prisma.CallGetPayload<typeof callWithCampaign>;

const TX_OPTIONS = { maxWait: 15_000, timeout: 15_000 };

/**
 * Runs `work` while holding the call's row lock (SELECT … FOR UPDATE). Every change to
 * a call goes through here, so two operations on the same call never interleave: the
 * second waits and then reads what the first committed. Locks are always taken in the
 * order call → offers → agent, which rules out deadlocks between these operations.
 *
 * Effects are merged into `fx` only when the transaction commits. With skipIfLocked, a
 * call somebody else is working on is skipped (returns null) instead of waited for.
 */
export async function withCallLock<T>(
  ctx: Ctx,
  callId: string,
  fx: Effects,
  work: (tx: Tx, call: LockedCall, local: Effects) => Promise<T>,
  options: { skipIfLocked?: boolean } = {},
): Promise<T | null> {
  const local = new Effects();
  const result = await ctx.prisma.$transaction(async (tx) => {
    const locked = options.skipIfLocked
      ? await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM calls WHERE id = ${callId} FOR UPDATE SKIP LOCKED`
      : await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM calls WHERE id = ${callId} FOR UPDATE`;
    if (locked.length === 0) return { found: false as const };
    const call = await tx.call.findUniqueOrThrow({ where: { id: callId }, include: { campaign: true } });
    return { found: true as const, value: await work(tx, call, local) };
  }, TX_OPTIONS);
  if (!result.found) return null;
  fx.merge(local);
  return result.value;
}

export async function inTransaction<T>(ctx: Ctx, fx: Effects, work: (tx: Tx, local: Effects) => Promise<T>): Promise<T> {
  const local = new Effects();
  const value = await ctx.prisma.$transaction((tx) => work(tx, local), TX_OPTIONS);
  fx.merge(local);
  return value;
}

export async function recordEvent(
  tx: Tx,
  callId: string,
  type: string,
  at: Date,
  agentId: string | null = null,
  data?: Prisma.InputJsonObject,
): Promise<void> {
  await tx.callEvent.create({ data: { callId, type, at, agentId, data } });
}
