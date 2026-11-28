import { Prisma, type PrismaClient } from '@prisma/client';
import { isEndReason, type CallEventView, type CallView, type OfferView } from '@ecomfy/shared';
import { toOfferPayload, verticalOf } from '../distribution/offering';

const callRow = Prisma.validator<Prisma.CallDefaultArgs>()({
  include: { campaign: true, winner: { select: { id: true, name: true } }, _count: { select: { offers: true } } },
});
type CallRow = Prisma.CallGetPayload<typeof callRow>;

const between = (from: Date | null, to: Date | null) => (from && to ? to.getTime() - from.getTime() : null);

export function toCallView(row: CallRow): CallView {
  return {
    id: row.id,
    providerCallId: row.providerCallId,
    fromNumber: row.fromNumber,
    campaign: { id: row.campaign.id, name: row.campaign.name },
    vertical: verticalOf(row.vertical),
    status: row.status,
    endReason: row.endReason && isEndReason(row.endReason) ? row.endReason : null,
    receivedAt: row.receivedAt.toISOString(),
    deadline: row.deadline.toISOString(),
    ringStartedAt: row.ringStartedAt?.toISOString() ?? null,
    assignedAt: row.assignedAt?.toISOString() ?? null,
    connectedAt: row.connectedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    winner: row.winner,
    offers: row._count.offers,
    timeToAssignMs: between(row.receivedAt, row.assignedAt),
    ringMs: between(row.ringStartedAt, row.assignedAt ?? row.endedAt),
    providerConnectMs: between(row.assignedAt, row.connectedAt),
  };
}

export class CallViews {
  constructor(private readonly prisma: PrismaClient) {}

  async latest(limit = 100): Promise<CallView[]> {
    const rows = await this.prisma.call.findMany({ ...callRow, orderBy: { receivedAt: 'desc' }, take: limit });
    return rows.map(toCallView);
  }

  async byIds(ids: string[]): Promise<CallView[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.call.findMany({ ...callRow, where: { id: { in: ids } } });
    return rows.map(toCallView);
  }

  async events(callId: string): Promise<CallEventView[]> {
    const rows = await this.prisma.callEvent.findMany({ where: { callId }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
    return rows.map((row) => ({
      id: row.id.toString(),
      type: row.type,
      agentId: row.agentId,
      at: row.at.toISOString(),
      data: row.data !== null && typeof row.data === 'object' && !Array.isArray(row.data) ? row.data : null,
    }));
  }

  /** What an agent's console shows when it opens: the calls still ringing for them. */
  async ringingFor(agentId: string, now: Date): Promise<OfferView[]> {
    const offers = await this.prisma.callOffer.findMany({
      where: { agentId, status: 'PENDING', call: { status: 'RINGING', deadline: { gt: now } } },
      include: { call: { include: { campaign: true } } },
      orderBy: { offeredAt: 'asc' },
    });
    return offers.map((offer) => ({ ...toOfferPayload(offer.call, offer.offeredAt), status: offer.status }));
  }
}
