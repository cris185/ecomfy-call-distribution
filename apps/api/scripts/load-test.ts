import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@ecomfy/shared';
import { loadConfig } from '../src/config';
import { newCallSid, newEventId, signedWebhook } from '../src/providers/simulated-provider';
import { summarize, toMarkdown, type LoadReport } from './load-report';

/**
 * End-to-end load test against a running server (pnpm dev): real HTTP webhooks, real
 * sockets, real Postgres. Agents are socket clients that acknowledge each offer, accept
 * after a human-like delay, talk, and hang up.
 *
 *   pnpm load --calls 500 --agents 500
 *   pnpm load --calls 500 --agents 50 --out ../../docs/load-runs/500-calls-50-agents.md
 */
const { values: args } = parseArgs({
  options: {
    calls: { type: 'string', default: '500' },
    agents: { type: 'string', default: '100' },
    'think-min': { type: 'string', default: '150' },
    'think-max': { type: 'string', default: '900' },
    'talk-min': { type: 'string', default: '1000' },
    'talk-max': { type: 'string', default: '3000' },
    api: { type: 'string', default: 'http://localhost:4000' },
    out: { type: 'string' },
  },
});

const CALLS = Number(args.calls);
const AGENTS = Number(args.agents);
const between = (min: string | undefined, max: string | undefined) => () =>
  Number(min) + Math.random() * (Number(max) - Number(min));
const thinkMs = between(args['think-min'], args['think-max']);
const talkMs = between(args['talk-min'], args['talk-max']);
const API = args.api ?? 'http://localhost:4000';
const CAMPAIGN = 'fe-florida';

const config = loadConfig();
const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
const runId = Date.now().toString(36);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function post(path: string, body: unknown, method = 'POST') {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function createAgents(): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < AGENTS; i += 10) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(10, AGENTS - i) }, (_, k) =>
        post('/agents', { name: `load-${runId}-${i + k}`, campaignIds: [CAMPAIGN], verticals: ['final_expense'] }),
      ),
    );
    for (const created of batch) {
      if (created.status !== 201 || typeof created.body?.id !== 'string') throw new Error(`agent create failed: ${created.status}`);
      ids.push(created.body.id);
    }
  }
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(ids.slice(i, i + 10).map((id) => post(`/agents/${id}`, { status: 'AVAILABLE' }, 'PATCH')));
  }
  return ids;
}

function connectAgent(agentId: string, tally: LoadReport['claims']): Promise<Socket<ServerToClientEvents, ClientToServerEvents>> {
  const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(API, {
    auth: { role: 'agent', agentId },
    transports: ['websocket'],
  });
  socket.on('offer:new', (offer, ack) => {
    ack(true);
    void (async () => {
      await wait(thinkMs());
      tally.attempts += 1;
      const accepted = await post(`/calls/${offer.callId}/accept`, { agentId });
      if (accepted.status === 200) {
        tally.won += 1;
        await wait(talkMs());
        await post(`/calls/${offer.callId}/hangup`, { agentId });
      } else {
        tally.lost[accepted.body?.error?.code ?? accepted.status] = (tally.lost[accepted.body?.error?.code ?? accepted.status] ?? 0) + 1;
      }
    })();
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function sendCall(): Promise<{ providerCallId: string; ms: number; status: number }> {
  const providerCallId = newCallSid();
  const { rawBody, headers } = signedWebhook(config.SIM_WEBHOOK_SECRET, {
    type: 'call.incoming',
    event_id: newEventId(),
    call_sid: providerCallId,
    from: `+1305${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
    campaign_id: CAMPAIGN,
    vertical: 'final_expense',
    timestamp: new Date().toISOString(),
  });
  const started = performance.now();
  const response = await fetch(`${API}/webhooks/simulated`, {
    method: 'POST',
    headers: Object.fromEntries(Object.entries(headers).filter((e): e is [string, string] => typeof e[1] === 'string')),
    body: rawBody,
  });
  await response.text();
  return { providerCallId, ms: performance.now() - started, status: response.status };
}

async function main() {
  console.log(`Load test ${runId}: ${CALLS} calls, ${AGENTS} agents → ${API}`);
  const agentIds = await createAgents();
  const tally: LoadReport['claims'] = { attempts: 0, won: 0, lost: {} };
  const sockets = await Promise.all(agentIds.map((id) => connectAgent(id, tally)));
  await wait(500);

  const started = performance.now();
  const webhooks = await Promise.all(Array.from({ length: CALLS }, () => sendCall()));
  const ingestMs = performance.now() - started;
  const providerCallIds = webhooks.map((w) => w.providerCallId);
  console.log(`${CALLS} webhooks answered in ${ingestMs.toFixed(0)} ms; waiting for every call to finish…`);

  const deadline = Date.now() + config.CALL_ANSWER_TIMEOUT_MS + 60_000;
  while (Date.now() < deadline) {
    const open = await prisma.call.count({
      where: { providerCallId: { in: providerCallIds }, status: { notIn: ['COMPLETED', 'UNANSWERED', 'ABANDONED'] } },
    });
    if (open === 0) break;
    await wait(1000);
  }
  const drainMs = performance.now() - started;

  const report = await summarize(prisma, {
    runId,
    calls: CALLS,
    agents: AGENTS,
    providerCallIds,
    webhookMs: webhooks.map((w) => w.ms),
    webhookErrors: webhooks.filter((w) => w.status >= 400).length,
    ingestMs,
    drainMs,
    claims: tally,
    settings: {
      answerTimeoutMs: config.CALL_ANSWER_TIMEOUT_MS,
      wrapUpMs: config.WRAP_UP_MS,
      ringGroupSize: config.RING_GROUP_SIZE,
      think: `${args['think-min']}–${args['think-max']} ms`,
      talk: `${args['talk-min']}–${args['talk-max']} ms`,
    },
  });

  sockets.forEach((socket) => socket.disconnect());
  for (let i = 0; i < agentIds.length; i += 10) {
    await Promise.all(agentIds.slice(i, i + 10).map((id) => post(`/agents/${id}`, { status: 'OFFLINE' }, 'PATCH')));
  }
  const markdown = toMarkdown(report);
  console.log(`\n${markdown}`);
  if (args.out) writeFileSync(args.out, markdown);
  await prisma.$disconnect();
  if (report.invariants.doubleAssigned > 0 || report.invariants.agentsOnTwoCalls > 0) process.exitCode = 1;
}

main().catch(async (error: unknown) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
