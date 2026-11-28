import type { CallView } from '@ecomfy/shared';
import { CALL_STATUS_LABEL, VERTICAL_LABEL, clock, duration, shortId, since } from '../format';

/** Ring time is measured live while the call is still ringing. */
const liveRing = (call: CallView, now: number) =>
  call.ringMs ?? (call.status === 'RINGING' ? since(call.ringStartedAt, now) : null);

const liveWait = (call: CallView, now: number) =>
  call.timeToAssignMs ?? (call.status === 'RINGING' || call.status === 'QUEUED' ? since(call.receivedAt, now) : null);

interface Props {
  calls: CallView[];
  now: number;
  selectedId: string | null;
  onSelect: (callId: string) => void;
}

export function CallsTable({ calls, now, selectedId, onSelect }: Props) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Call ID</th>
            <th>Campaña</th>
            <th>Producto</th>
            <th>Entrada</th>
            <th>Estado</th>
            <th>Agente ganador</th>
            <th className="num">Hasta asignación</th>
            <th className="num">Timbró</th>
            <th className="num">Conexión proveedor</th>
          </tr>
        </thead>
        <tbody>
          {calls.length === 0 && (
            <tr>
              <td colSpan={9} className="empty">
                Aún no hay llamadas. Usa el simulador para generar una.
              </td>
            </tr>
          )}
          {calls.map((call) => {
            const waiting = call.status === 'QUEUED' || call.status === 'RINGING';
            return (
              <tr
                key={call.id}
                className={call.id === selectedId ? 'is-selected' : undefined}
                onClick={() => onSelect(call.id)}
              >
                <td className="mono">{shortId(call.id)}</td>
                <td>{call.campaign.name}</td>
                <td>{VERTICAL_LABEL[call.vertical]}</td>
                <td className="mono">{clock(call.receivedAt)}</td>
                <td>
                  <span className={`badge badge--${call.status.toLowerCase()}`}>{CALL_STATUS_LABEL[call.status]}</span>
                </td>
                <td>{call.winner?.name ?? '—'}</td>
                <td className={`num mono ${waiting ? 'live' : ''}`}>{duration(liveWait(call, now))}</td>
                <td className={`num mono ${call.status === 'RINGING' ? 'live' : ''}`}>{duration(liveRing(call, now))}</td>
                <td className="num mono">{duration(call.providerConnectMs)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
