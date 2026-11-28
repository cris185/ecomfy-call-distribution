import { useState } from 'react';
import { useNow, type useMonitor } from '../hooks/useMonitor';
import { AgentsTable } from './AgentsTable';
import { CallsTable } from './CallsTable';
import { CallTimeline } from './CallTimeline';
import { KpiGrid } from './KpiGrid';

export function MonitorView({ monitor }: { monitor: ReturnType<typeof useMonitor> }) {
  const now = useNow();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? monitor.calls.get(selectedId) : undefined;

  return (
    <div className="stack">
      <KpiGrid metrics={monitor.metrics} />

      <section className="stack">
        <h2 className="section-title">Monitoreo de llamadas</h2>
        <div className={selected ? 'split' : undefined}>
          <CallsTable calls={monitor.callList} now={now} selectedId={selectedId} onSelect={setSelectedId} />
          {selected && <CallTimeline call={selected} agents={monitor.agents} onClose={() => setSelectedId(null)} />}
        </div>
      </section>

      <section className="stack">
        <h2 className="section-title">Monitoreo de agentes</h2>
        <AgentsTable agents={monitor.agentList} />
      </section>
    </div>
  );
}
