import { useState, type FormEvent } from 'react';
import { VERTICALS, type CampaignView, type Vertical } from '@ecomfy/shared';
import { RequestError, api } from '../api';
import { CALL_STATUS_LABEL, VERTICAL_LABEL, duration, shortId, since } from '../format';
import { useNow, type useMonitor } from '../hooks/useMonitor';

interface Props {
  monitor: ReturnType<typeof useMonitor>;
  campaigns: CampaignView[];
}

/**
 * Plays the telephony carrier. Every button goes through the signed webhook pipeline,
 * the same path a real provider (and the load test) uses.
 */
export function SimulatorView({ monitor, campaigns }: Props) {
  const now = useNow();
  const [campaignId, setCampaignId] = useState(campaigns[0]?.id ?? '');
  const [vertical, setVertical] = useState<Vertical>('final_expense');
  const [duplicate, setDuplicate] = useState(false);
  const [burst, setBurst] = useState(10);
  const [result, setResult] = useState<string | null>(null);
  const selectedCampaign = campaignId || campaigns[0]?.id || '';

  const sendOne = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const { deliveries } = await api.simulateCall({ campaignId: selectedCampaign, vertical, duplicate });
      setResult(deliveries.map((d) => `${d.outcome}${d.callId ? ` → ${shortId(d.callId)}` : ''}`).join(' · '));
    } catch (error) {
      setResult(error instanceof RequestError ? `${error.status} ${error.code}: ${error.message}` : 'error');
    }
  };

  const sendBurst = async () => {
    const started = performance.now();
    const outcomes = await Promise.allSettled(
      Array.from({ length: burst }, () => api.simulateCall({ campaignId: selectedCampaign, vertical })),
    );
    const ok = outcomes.filter((outcome) => outcome.status === 'fulfilled').length;
    setResult(`${ok}/${burst} webhooks aceptados en ${Math.round(performance.now() - started)} ms`);
  };

  const live = monitor.callList.filter((call) => ['QUEUED', 'RINGING', 'ASSIGNED', 'CONNECTED'].includes(call.status));

  return (
    <div className="stack">
      <section className="panel">
        <header className="panel__header">
          <div>
            <h3>Entrada de llamadas</h3>
            <p className="muted small">Simula el webhook del proveedor cuando un prospecto llama al número publicado.</p>
          </div>
        </header>
        <form className="editor" onSubmit={sendOne}>
          <div className="row wrap">
            <label className="field">
              <span>Campaña</span>
              <select value={selectedCampaign} onChange={(e) => setCampaignId(e.target.value)}>
                {campaigns.map((campaign) => (
                  <option key={campaign.id} value={campaign.id}>
                    {campaign.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Producto</span>
              <select value={vertical} onChange={(e) => setVertical(VERTICALS.find((v) => v === e.target.value) ?? 'final_expense')}>
                {VERTICALS.map((v) => (
                  <option key={v} value={v}>
                    {VERTICAL_LABEL[v]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={duplicate} onChange={(e) => setDuplicate(e.target.checked)} />
            Enviar el mismo webhook dos veces (escenario 5)
          </label>
          <div className="row wrap">
            <button className="btn btn--primary">Entra una llamada</button>
            <span className="muted">o</span>
            <input
              className="input--narrow"
              type="number"
              min={1}
              max={500}
              value={burst}
              onChange={(e) => setBurst(Math.min(500, Math.max(1, Number(e.target.value) || 1)))}
            />
            <button type="button" className="btn" onClick={() => void sendBurst()}>
              Ráfaga simultánea
            </button>
          </div>
          {result && <p className="mono small">{result}</p>}
        </form>
      </section>

      <section className="panel">
        <header className="panel__header">
          <h3>Llamadas en curso</h3>
        </header>
        {live.length === 0 && <p className="muted small">No hay llamadas en curso.</p>}
        <ul className="live-list">
          {live.map((call) => (
            <li key={call.id}>
              <span className="mono">{shortId(call.id)}</span>
              <span className={`badge badge--${call.status.toLowerCase()}`}>{CALL_STATUS_LABEL[call.status]}</span>
              <span>{call.campaign.name}</span>
              <span className="muted">{call.winner?.name ?? `${call.offers} ofertas`}</span>
              <span className="mono muted">{duration(since(call.receivedAt, now))}</span>
              <button className="btn btn--small btn--danger" onClick={() => void api.simulateHangup(call.id)}>
                Prospecto cuelga
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
