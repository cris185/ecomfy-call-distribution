import { useEffect, useState } from 'react';
import type { AgentView, CallEventView, CallView } from '@ecomfy/shared';
import { api } from '../api';
import { CALL_STATUS_LABEL, shortId } from '../format';

const EVENT_LABEL: Record<string, string> = {
  received: 'Webhook recibido',
  queued: 'En cola',
  offered: 'Timbra a',
  offer_delivered: 'Notificación entregada a',
  rejected: 'Rechazó',
  offer_cancelled: 'Oferta cancelada para',
  claim_lost: 'Llegó tarde',
  assigned: 'Asignada a',
  offer_lost: 'Perdió la carrera',
  connected: 'Proveedor conectó',
  completed: 'Completada',
  unanswered: 'Sin respuesta',
  abandoned: 'Abandonada',
  bridge_failed: 'Proveedor no alcanzó a',
};

interface Props {
  call: CallView;
  agents: Map<string, AgentView>;
  onClose: () => void;
}

/** The call's journey: every event with its millisecond offset from arrival. */
export function CallTimeline({ call, agents, onClose }: Props) {
  const [events, setEvents] = useState<CallEventView[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .callEvents(call.id)
      .then((list) => alive && setEvents(list))
      .catch((error: unknown) => console.error(error));
    return () => {
      alive = false;
    };
  }, [call.id, call.status]);

  const start = new Date(call.receivedAt).getTime();
  return (
    <aside className="panel timeline">
      <header className="panel__header">
        <div>
          <h3>Recorrido de {shortId(call.id)}</h3>
          <p className="muted">
            {call.campaign.name} · {CALL_STATUS_LABEL[call.status]} · {call.fromNumber}
          </p>
        </div>
        <button className="btn btn--ghost" onClick={onClose} aria-label="Cerrar">
          ✕
        </button>
      </header>
      <ol className="timeline__list">
        {events.map((event) => {
          const agentName = event.agentId ? (agents.get(event.agentId)?.name ?? shortId(event.agentId)) : '';
          const latency = event.data && typeof event.data.latencyMs === 'number' ? ` (${event.data.latencyMs} ms)` : '';
          const reason = event.data && typeof event.data.reason === 'string' ? ` · ${event.data.reason}` : '';
          return (
            <li key={event.id}>
              <span className="mono timeline__offset">+{new Date(event.at).getTime() - start} ms</span>
              <span>
                {EVENT_LABEL[event.type] ?? event.type} {agentName}
                {latency}
                {reason}
              </span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
