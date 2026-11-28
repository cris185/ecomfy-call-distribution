import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import {
  MONITOR_ROOM,
  agentRoom,
  type ClientToServerEvents,
  type OfferCancelledPayload,
  type OfferPayload,
  type OfferTakenPayload,
  type ServerToClientEvents,
} from '@ecomfy/shared';
import type { Clock } from '../clock';
import type { DistributionService, Notifier } from '../distribution/service';
import type { AgentViews } from '../views/agent-views';
import type { CallViews } from '../views/call-views';
import type { MetricsReader } from '../views/metrics';

export type Io = Server<ClientToServerEvents, ServerToClientEvents>;
type ClientSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const authSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('agent'), agentId: z.string().min(1).max(64) }),
  z.object({ role: z.literal('monitor') }),
]);

interface GatewayOptions {
  offerAckTimeoutMs: number;
  /** Monitor updates are batched: under load, hundreds of changes become one push per interval. */
  flushIntervalMs: number;
}

/**
 * Offers go to the agent's room at once, each with an acknowledgement so the server
 * knows when the browser actually received it. Monitor updates (calls, agents, metrics)
 * are coalesced and pushed every flushIntervalMs, reading the committed rows.
 *
 * Presence is counted per agent in this process: two tabs are one agent, and the agent
 * is disconnected only when the last one closes. With several API nodes this count
 * would move to Redis (see docs).
 */
export class SocketGateway implements Notifier {
  private readonly consoles = new Map<string, number>();
  private readonly dirtyCalls = new Set<string>();
  private readonly dirtyAgents = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(
    private readonly io: Io,
    private readonly views: { calls: CallViews; agents: AgentViews; metrics: MetricsReader },
    private readonly clock: Clock,
    private readonly options: GatewayOptions,
  ) {}

  bind(distribution: DistributionService): void {
    this.io.on('connection', (socket) => this.onConnection(socket, distribution));
    this.timer = setInterval(() => void this.flush(), this.options.flushIntervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  offer(agentId: string, payload: OfferPayload, onDelivered: () => void): void {
    this.io
      .to(agentRoom(agentId))
      .timeout(this.options.offerAckTimeoutMs)
      .emit('offer:new', payload, (_error: Error | null, acks: true[]) => {
        if (acks.length > 0) onDelivered();
      });
  }

  offerTaken(agentIds: string[], payload: OfferTakenPayload): void {
    if (agentIds.length) this.io.to(agentIds.map(agentRoom)).emit('offer:taken', payload);
  }

  offerCancelled(agentIds: string[], payload: OfferCancelledPayload): void {
    if (agentIds.length) this.io.to(agentIds.map(agentRoom)).emit('offer:cancelled', payload);
  }

  callChanged(callId: string): void {
    this.dirtyCalls.add(callId);
  }

  agentChanged(agentId: string): void {
    this.dirtyAgents.add(agentId);
  }

  private onConnection(socket: ClientSocket, distribution: DistributionService): void {
    const auth = authSchema.safeParse(socket.handshake.auth);
    if (!auth.success) {
      socket.disconnect(true);
      return;
    }
    if (auth.data.role === 'monitor') {
      void socket.join(MONITOR_ROOM);
      return;
    }
    const { agentId } = auth.data;
    void socket.join(agentRoom(agentId));
    const open = (this.consoles.get(agentId) ?? 0) + 1;
    this.consoles.set(agentId, open);
    if (open === 1) distribution.agentConnected(agentId).catch(() => socket.disconnect(true));

    socket.on('disconnect', () => {
      const left = (this.consoles.get(agentId) ?? 1) - 1;
      if (left > 0) {
        this.consoles.set(agentId, left);
        return;
      }
      this.consoles.delete(agentId);
      distribution.agentDisconnected(agentId).catch((error: unknown) => console.error('agentDisconnected', error));
    });
  }

  private async flush(): Promise<void> {
    if (this.flushing || (this.dirtyCalls.size === 0 && this.dirtyAgents.size === 0)) return;
    this.flushing = true;
    const callIds = [...this.dirtyCalls];
    const agentIds = [...this.dirtyAgents];
    this.dirtyCalls.clear();
    this.dirtyAgents.clear();
    try {
      const [calls, agents, metrics] = await Promise.all([
        this.views.calls.byIds(callIds),
        this.views.agents.byIds(agentIds),
        this.views.metrics.read(this.clock.now()),
      ]);
      for (const call of calls) this.io.to(MONITOR_ROOM).emit('call:updated', call);
      for (const agent of agents) this.io.to([MONITOR_ROOM, agentRoom(agent.id)]).emit('agent:updated', agent);
      this.io.to(MONITOR_ROOM).emit('metrics:updated', metrics);
    } catch (error) {
      callIds.forEach((id) => this.dirtyCalls.add(id));
      agentIds.forEach((id) => this.dirtyAgents.add(id));
      console.error('monitor flush failed', error);
    } finally {
      this.flushing = false;
    }
  }
}
