import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import type { Vertical } from '@ecomfy/shared';

const prisma = new PrismaClient();

const CAMPAIGNS = [
  { id: 'fe-florida', name: 'Final Expense · Florida' },
  { id: 'life-texas', name: 'Life · Texas' },
  { id: 'auto-national', name: 'Auto · National' },
];

const AGENTS: Array<{ name: string; campaigns: string[]; verticals: Vertical[] }> = [
  { name: 'Ana Ruiz', campaigns: ['fe-florida', 'life-texas'], verticals: ['final_expense', 'life'] },
  { name: 'Beto Gómez', campaigns: ['fe-florida'], verticals: ['final_expense'] },
  { name: 'Carla Méndez', campaigns: ['fe-florida', 'life-texas'], verticals: ['final_expense', 'life', 'health'] },
  { name: 'Diego Torres', campaigns: ['auto-national'], verticals: ['auto', 'home'] },
  { name: 'Elena Vargas', campaigns: ['fe-florida', 'life-texas', 'auto-national'], verticals: ['final_expense', 'life', 'auto'] },
];

async function main() {
  for (const campaign of CAMPAIGNS) {
    await prisma.campaign.upsert({ where: { id: campaign.id }, create: campaign, update: { name: campaign.name } });
  }
  if ((await prisma.agent.count()) > 0) {
    console.log('Agents already exist; seeded campaigns only.');
    return;
  }
  for (const agent of AGENTS) {
    await prisma.agent.create({
      data: {
        name: agent.name,
        status: 'AVAILABLE',
        statusSince: new Date(),
        verticals: agent.verticals,
        campaigns: { create: agent.campaigns.map((campaignId) => ({ campaignId })) },
      },
    });
  }
  console.log(`Seeded ${CAMPAIGNS.length} campaigns and ${AGENTS.length} agents.`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
