import { createServer } from 'node:http';
import { PrismaClient } from '@prisma/client';
import { Server } from 'socket.io';
import { systemClock } from './clock';
import { loadConfig } from './config';
import { buildContainer, buildViews } from './container';
import { TimerScheduler } from './distribution/timer-scheduler';
import { createApp } from './http/app';
import { SimulatedProvider } from './providers/simulated-provider';
import { SocketGateway, type Io } from './realtime/socket-gateway';

const config = loadConfig();
const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
const httpServer = createServer();
const io: Io = new Server(httpServer, { cors: { origin: config.WEB_ORIGIN } });

const gateway = new SocketGateway(io, buildViews(prisma), systemClock, {
  offerAckTimeoutMs: config.OFFER_ACK_TIMEOUT_MS,
  flushIntervalMs: 150,
});

let sweep: () => void = () => undefined;
const scheduler = new TimerScheduler(() => sweep());

const span = Math.max(0, config.SIM_CONNECT_LATENCY_MAX_MS - config.SIM_CONNECT_LATENCY_MIN_MS);
const simulated = new SimulatedProvider({
  secret: config.SIM_WEBHOOK_SECRET,
  connectLatencyMs: () => config.SIM_CONNECT_LATENCY_MIN_MS + Math.random() * span,
  autoConnect: true,
});

const container = buildContainer({
  prisma,
  clock: systemClock,
  settings: {
    callAnswerTimeoutMs: config.CALL_ANSWER_TIMEOUT_MS,
    wrapUpMs: config.WRAP_UP_MS,
    reconnectGraceMs: config.RECONNECT_GRACE_MS,
    ringGroupSize: config.RING_GROUP_SIZE,
  },
  notifier: gateway,
  scheduler,
  simulated,
});

sweep = () => {
  container.distribution.sweep().catch((error: unknown) => console.error('sweep failed', error));
};
gateway.bind(container.distribution);
httpServer.on('request', createApp(container, { webOrigin: config.WEB_ORIGIN, simulatorSecret: config.SIM_WEBHOOK_SECRET }));

/** Nobody holds a socket right after a restart; whoever reconnects within the grace period keeps their offers. */
async function recoverAfterRestart(): Promise<void> {
  await prisma.agent.updateMany({
    where: { connected: true },
    data: { connected: false, disconnectedAt: systemClock.now() },
  });
  scheduler.wakeAt(new Date(Date.now() + config.RECONNECT_GRACE_MS));
  sweep();
}

const sweepTimer = setInterval(sweep, config.SWEEP_INTERVAL_MS);

recoverAfterRestart()
  .then(() => {
    httpServer.listen(config.PORT, () => console.log(`API listening on http://localhost:${config.PORT}`));
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });

function shutdown(): void {
  clearInterval(sweepTimer);
  scheduler.stop();
  gateway.stop();
  io.close();
  void prisma.$disconnect().finally(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
