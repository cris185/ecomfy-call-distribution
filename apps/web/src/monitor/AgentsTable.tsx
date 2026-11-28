import type { AgentView } from '@ecomfy/shared';
import { AGENT_STATUS_LABEL } from '../format';

export function AgentStatus({ agent }: { agent: AgentView }) {
  return (
    <span className="agent-status">
      <span className={`dot ${agent.connected ? 'dot--on' : 'dot--off'}`} title={agent.connected ? 'Consola abierta' : 'Sin consola'} />
      <span className={`badge badge--agent-${agent.status.toLowerCase()}`}>{AGENT_STATUS_LABEL[agent.status]}</span>
    </span>
  );
}

export function AgentsTable({ agents }: { agents: AgentView[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Agente</th>
            <th>Estado</th>
            <th>Campañas</th>
            <th className="num" title="Ofertas que le timbraron">Recibidas</th>
            <th className="num">Aceptadas</th>
            <th className="num">Rechazadas</th>
            <th className="num" title="Otro agente la tomó primero">Perdidas</th>
            <th className="num" title="Vencieron mientras le timbraban">Vencidas</th>
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => (
            <tr key={agent.id}>
              <td>{agent.name}</td>
              <td>
                <AgentStatus agent={agent} />
              </td>
              <td className="muted">{agent.campaigns.map((campaign) => campaign.name).join(', ') || '—'}</td>
              <td className="num mono">{agent.stats.offered}</td>
              <td className="num mono">{agent.stats.accepted}</td>
              <td className="num mono">{agent.stats.rejected}</td>
              <td className="num mono">{agent.stats.lost}</td>
              <td className="num mono">{agent.stats.missed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
