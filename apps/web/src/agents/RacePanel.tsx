import { useState } from 'react';
import type { AgentView, CallView } from '@ecomfy/shared';
import { RequestError, api } from '../api';
import { shortId } from '../format';

interface Attempt {
  agent: string;
  outcome: string;
  ok: boolean;
  ms: number;
}

/**
 * The defense demo: every open console claims the same ringing call in the same
 * instant (parallel HTTP requests). The backend lets exactly one through.
 */
export function RacePanel({ ringing, agents }: { ringing: CallView[]; agents: AgentView[] }) {
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [callId, setCallId] = useState<string | null>(null);

  const race = async (call: CallView) => {
    setCallId(call.id);
    const started = performance.now();
    const results = await Promise.allSettled(agents.map((agent) => api.accept(call.id, agent.id)));
    setAttempts(
      results.map((result, i) => ({
        agent: agents[i]?.name ?? '?',
        ok: result.status === 'fulfilled',
        outcome:
          result.status === 'fulfilled'
            ? 'GANÓ (200)'
            : result.reason instanceof RequestError
              ? `${result.reason.status} ${result.reason.code}`
              : 'error',
        ms: Math.round(performance.now() - started),
      })),
    );
  };

  return (
    <section className="panel">
      <header className="panel__header">
        <div>
          <h3>Carrera: todos aceptan a la vez</h3>
          <p className="muted small">
            Envía en paralelo un “Aceptar” de cada agente con consola abierta para la misma llamada.
          </p>
        </div>
      </header>
      {ringing.length === 0 ? (
        <p className="muted small">No hay llamadas timbrando. Genera una en el simulador.</p>
      ) : (
        <div className="row wrap">
          {ringing.slice(0, 6).map((call) => (
            <button key={call.id} className="btn btn--primary" onClick={() => void race(call)}>
              Carrera por {shortId(call.id)} ({call.offers} timbrando)
            </button>
          ))}
        </div>
      )}
      {callId && attempts.length > 0 && (
        <table className="table table--compact">
          <thead>
            <tr>
              <th>Agente</th>
              <th>Respuesta del backend</th>
            </tr>
          </thead>
          <tbody>
            {attempts.map((attempt) => (
              <tr key={attempt.agent}>
                <td>{attempt.agent}</td>
                <td className={attempt.ok ? 'ok' : 'muted'}>{attempt.outcome}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
