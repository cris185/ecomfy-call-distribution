import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentView, CallView, MetricsView } from '@ecomfy/shared';
import { api } from '../api';
import { connectSocket } from '../realtime';

interface Pending {
  calls: Map<string, CallView>;
  agents: Map<string, AgentView>;
  metrics: MetricsView | null;
}

/**
 * The live picture: one REST load, then socket deltas. Deltas are buffered and applied
 * once per animation frame, so a burst of 500 calls is a handful of renders, not 500.
 * A reconnect reloads everything, since deltas sent while offline are lost.
 */
export function useMonitor() {
  const [calls, setCalls] = useState(new Map<string, CallView>());
  const [agents, setAgents] = useState(new Map<string, AgentView>());
  const [metrics, setMetrics] = useState<MetricsView | null>(null);
  const [online, setOnline] = useState(false);
  const pending = useRef<Pending>({ calls: new Map(), agents: new Map(), metrics: null });
  const frame = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const flush = () => {
      frame.current = null;
      const batch = pending.current;
      pending.current = { calls: new Map(), agents: new Map(), metrics: null };
      if (batch.calls.size) setCalls((prev) => new Map([...prev, ...batch.calls]));
      if (batch.agents.size) setAgents((prev) => new Map([...prev, ...batch.agents]));
      if (batch.metrics) setMetrics(batch.metrics);
    };
    const schedule = () => {
      frame.current ??= requestAnimationFrame(flush);
    };
    const load = async () => {
      const [callList, agentList, snapshot] = await Promise.all([api.calls(), api.agents(), api.metrics()]);
      if (!alive) return;
      setCalls(new Map(callList.map((call) => [call.id, call])));
      setAgents(new Map(agentList.map((agent) => [agent.id, agent])));
      setMetrics(snapshot);
    };

    const socket = connectSocket({ role: 'monitor' });
    socket.on('connect', () => {
      setOnline(true);
      load().catch((error: unknown) => console.error(error));
    });
    socket.on('disconnect', () => setOnline(false));
    socket.on('call:updated', (call) => {
      pending.current.calls.set(call.id, call);
      schedule();
    });
    socket.on('agent:updated', (agent) => {
      pending.current.agents.set(agent.id, agent);
      schedule();
    });
    socket.on('metrics:updated', (snapshot) => {
      pending.current.metrics = snapshot;
      schedule();
    });
    return () => {
      alive = false;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      socket.disconnect();
    };
  }, []);

  const callList = useMemo(
    () => [...calls.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 200),
    [calls],
  );
  const agentList = useMemo(() => [...agents.values()].sort((a, b) => a.name.localeCompare(b.name)), [agents]);

  /** A REST answer we already hold (e.g. a just-created agent) need not wait for the socket. */
  const remember = useCallback((agent: AgentView) => setAgents((prev) => new Map(prev).set(agent.id, agent)), []);

  return { calls, callList, agents, agentList, metrics, online, remember };
}

export function useNow(intervalMs = 250): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
