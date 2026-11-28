import { useState } from 'react';
import type { AgentView, CallView, CampaignView } from '@ecomfy/shared';
import { VERTICAL_LABEL, duration, since } from '../format';
import { AgentStatus } from '../monitor/AgentsTable';
import { AgentEditor } from './AgentEditor';
import { useAgentConsole } from './useAgentConsole';

interface Props {
  agent: AgentView;
  activeCall: CallView | undefined;
  campaigns: CampaignView[];
  now: number;
  onSaved: (agent: AgentView) => void;
}

/** What one agent sees: their status, calls ringing for them, and the call they are on. */
export function AgentConsole({ agent, activeCall, campaigns, now, onSaved }: Props) {
  const session = useAgentConsole(agent.id);
  const [editing, setEditing] = useState(false);
  const inWrapUp = agent.status === 'BUSY' && !agent.activeCallId;

  return (
    <article className="console">
      <header className="console__header">
        <div>
          <h3>{agent.name}</h3>
          <AgentStatus agent={agent} />
        </div>
        <div className="row">
          {agent.status === 'AVAILABLE' ? (
            <button className="btn btn--small" onClick={() => void session.setStatus('OFFLINE')}>
              Desconectarme
            </button>
          ) : (
            <button
              className="btn btn--small btn--primary"
              disabled={Boolean(agent.activeCallId)}
              onClick={() => void session.setStatus('AVAILABLE')}
            >
              {inWrapUp ? 'Terminar wrap-up' : 'Disponible'}
            </button>
          )}
          <button className="btn btn--small btn--ghost" onClick={() => setEditing((value) => !value)}>
            Editar
          </button>
        </div>
      </header>

      {editing && (
        <AgentEditor
          campaigns={campaigns}
          agent={agent}
          onSaved={(saved) => {
            onSaved(saved);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}

      <p className="muted small">
        {agent.campaigns.map((c) => c.name).join(', ') || 'Sin campañas'} · {agent.verticals.map((v) => VERTICAL_LABEL[v]).join(', ') || 'sin verticales'}
      </p>

      {activeCall && (
        <div className="call-card call-card--active">
          <div>
            <strong>En llamada</strong> · {activeCall.campaign.name}
            <div className="mono small">
              {activeCall.fromNumber} · {activeCall.status === 'CONNECTED' ? 'conectada' : 'conectando…'} ·{' '}
              {duration(since(activeCall.connectedAt ?? activeCall.assignedAt, now))}
            </div>
          </div>
          <button className="btn btn--danger" onClick={() => void session.hangup(activeCall.id)}>
            Colgar
          </button>
        </div>
      )}

      {session.offers.map((offer) => {
        const left = Math.max(0, new Date(offer.deadline).getTime() - now);
        return (
          <div key={offer.callId} className="call-card call-card--ringing">
            <div>
              <strong>Timbrando</strong> · {offer.campaign.name} · {VERTICAL_LABEL[offer.vertical]}
              <div className="mono small">
                {offer.fromNumber} · vence en {duration(left)}
              </div>
            </div>
            <div className="row">
              <button className="btn btn--primary" onClick={() => void session.accept(offer.callId)}>
                Aceptar
              </button>
              <button className="btn" onClick={() => void session.reject(offer.callId)}>
                Rechazar
              </button>
            </div>
          </div>
        );
      })}

      <footer className="console__footer">
        <span className={`small ${session.linked ? 'ok' : 'warn'}`}>{session.linked ? 'Socket conectado' : 'Socket caído'}</span>
        {session.linked ? (
          <button className="btn btn--small btn--ghost" onClick={session.cutConnection}>
            Simular caída
          </button>
        ) : (
          <button className="btn btn--small btn--ghost" onClick={session.reconnect}>
            Reconectar
          </button>
        )}
      </footer>
      {session.log.length > 0 && (
        <ul className="console__log small">
          {session.log.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </article>
  );
}
