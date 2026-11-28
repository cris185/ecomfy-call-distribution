import { Prisma, type PrismaClient } from '@prisma/client';
import { ACTIVE_CALL_STATUSES, isVertical, type AgentStatsView, type AgentView } from '@ecomfy/shared';

const agentRow = Prisma.validator<Prisma.AgentDefaultArgs>()({
  include: { campaigns: { include: { campaign: true }, orderBy: { campaignId: 'asc' } } },
});
type AgentRow = Prisma.AgentGetPayload<typeof agentRow>;

const emptyStats = (): AgentStatsView => ({ offered: 0, accepted: 0, rejected: 0, missed: 0, lost: 0 });

export class AgentViews {
  constructor(private readonly prisma: PrismaClient) {}

  async all(): Promise<AgentView[]> {
    const rows = await this.prisma.agent.findMany({ ...agentRow, orderBy: { name: 'asc' } });
    return this.build(rows);
  }

  async byIds(ids: string[]): Promise<AgentView[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.agent.findMany({ ...agentRow, where: { id: { in: ids } } });
    return this.build(rows);
  }

  private async build(rows: AgentRow[]): Promise<AgentView[]> {
    const ids = rows.map((row) => row.id);
    const [offerCounts, activeCalls] = await Promise.all([
      this.prisma.callOffer.groupBy({ by: ['agentId', 'status'], where: { agentId: { in: ids } }, _count: { _all: true } }),
      this.prisma.call.findMany({
        where: { winnerAgentId: { in: ids }, status: { in: [...ACTIVE_CALL_STATUSES] } },
        select: { id: true, winnerAgentId: true },
      }),
    ]);

    const stats = new Map<string, AgentStatsView>();
    for (const { agentId, status, _count } of offerCounts) {
      const entry = stats.get(agentId) ?? emptyStats();
      entry.offered += _count._all;
      if (status === 'ACCEPTED') entry.accepted += _count._all;
      if (status === 'REJECTED') entry.rejected += _count._all;
      if (status === 'EXPIRED') entry.missed += _count._all;
      if (status === 'LOST') entry.lost += _count._all;
      stats.set(agentId, entry);
    }
    const activeByAgent = new Map(activeCalls.map((call) => [call.winnerAgentId, call.id]));

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      connected: row.connected,
      statusSince: row.statusSince.toISOString(),
      campaigns: row.campaigns.map((link) => ({ id: link.campaign.id, name: link.campaign.name })),
      verticals: row.verticals.filter(isVertical),
      activeCallId: activeByAgent.get(row.id) ?? null,
      stats: stats.get(row.id) ?? emptyStats(),
    }));
  }
}
