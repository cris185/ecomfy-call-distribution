import type { PrismaClient } from '@prisma/client';
import type { CreateAgentInput, UpdateAgentInput } from '@ecomfy/shared';
import type { Clock } from '../clock';
import type { DistributionService } from '../distribution/service';
import { DomainError } from '../errors';

/** Creating and editing agents. Status changes go through the distribution engine. */
export class AgentAdmin {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
    private readonly distribution: DistributionService,
  ) {}

  async create(input: CreateAgentInput): Promise<string> {
    await this.assertCampaignsExist(input.campaignIds);
    const agent = await this.prisma.agent.create({
      data: {
        name: input.name,
        statusSince: this.clock.now(),
        verticals: input.verticals,
        campaigns: { create: input.campaignIds.map((campaignId) => ({ campaignId })) },
      },
    });
    return agent.id;
  }

  async update(agentId: string, input: UpdateAgentInput): Promise<void> {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) throw new DomainError('NOT_FOUND', 'Agent not found');
    if (input.campaignIds) await this.assertCampaignsExist(input.campaignIds);

    await this.prisma.$transaction(async (tx) => {
      if (input.verticals) await tx.agent.update({ where: { id: agentId }, data: { verticals: input.verticals } });
      if (input.campaignIds) {
        await tx.agentCampaign.deleteMany({ where: { agentId } });
        await tx.agentCampaign.createMany({ data: input.campaignIds.map((campaignId) => ({ agentId, campaignId })) });
      }
    });
    if (input.status) await this.distribution.setAgentStatus(agentId, input.status);
  }

  private async assertCampaignsExist(campaignIds: string[]): Promise<void> {
    const found = await this.prisma.campaign.count({ where: { id: { in: campaignIds } } });
    if (found !== new Set(campaignIds).size) throw new DomainError('VALIDATION_FAILED', 'Unknown campaign id');
  }
}
