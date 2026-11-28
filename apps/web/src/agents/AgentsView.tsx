import { useEffect, useState } from 'react';
import type { AgentView, CampaignView } from '@ecomfy/shared';
import { useNow, type useMonitor } from '../hooks/useMonitor';
import { AgentConsole } from './AgentConsole';
import { AgentEditor } from './AgentEditor';
import { RacePanel } from './RacePanel';

/** Each console is a socket; open a handful by default, the rest on demand. */
const DEFAULT_OPEN_CONSOLES = 6;

interface Props {
  monitor: ReturnType<typeof useMonitor>;
  campaigns: CampaignView[];
  onAgentSaved: (agent: AgentView) => void;
}

/**
 * Agent management plus live consoles. A console is a real socket as that agent, so
 * opening one is what makes the agent reachable; closing it starts the grace period.
 */
export function AgentsView({ monitor, campaigns, onAgentSaved }: Props) {
  const now = useNow();
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (chosen === null && monitor.agentList.length > 0) {
      setChosen(new Set(monitor.agentList.slice(0, DEFAULT_OPEN_CONSOLES).map((agent) => agent.id)));
    }
  }, [chosen, monitor.agentList]);

  const isOpen = (agentId: string) => chosen?.has(agentId) ?? false;
  const toggle = (agentId: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(agentId)) next.delete(agentId);
      else next.add(agentId);
      return next;
    });

  const consoles = monitor.agentList.filter((agent) => isOpen(agent.id));
  const ringing = monitor.callList.filter((call) => call.status === 'RINGING');

  return (
    <div className="stack">
      <section className="panel">
        <header className="panel__header">
          <div>
            <h3>Agentes registrados</h3>
            <p className="muted small">Marca un agente para abrir su consola en esta pestaña.</p>
          </div>
          <button className="btn btn--primary" onClick={() => setCreating((value) => !value)}>
            {creating ? 'Cerrar' : 'Nuevo agente'}
          </button>
        </header>
        {creating && (
          <AgentEditor
            campaigns={campaigns}
            onSaved={(agent) => {
              onAgentSaved(agent);
              setChosen((prev) => new Set(prev).add(agent.id));
              setCreating(false);
            }}
          />
        )}
        <div className="chips">
          {monitor.agentList.map((agent) => (
            <label key={agent.id} className={`chip ${isOpen(agent.id) ? 'is-on' : ''}`}>
              <input type="checkbox" checked={isOpen(agent.id)} onChange={() => toggle(agent.id)} />
              {agent.name}
            </label>
          ))}
        </div>
      </section>

      <RacePanel ringing={ringing} agents={consoles} />

      <div className="console-grid">
        {consoles.map((agent) => (
          <AgentConsole
            key={agent.id}
            agent={agent}
            activeCall={agent.activeCallId ? monitor.calls.get(agent.activeCallId) : undefined}
            campaigns={campaigns}
            now={now}
            onSaved={onAgentSaved}
          />
        ))}
      </div>
    </div>
  );
}
