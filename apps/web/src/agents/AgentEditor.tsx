import { useState, type FormEvent } from 'react';
import { VERTICALS, type AgentView, type CampaignView, type Vertical } from '@ecomfy/shared';
import { RequestError, api } from '../api';
import { VERTICAL_LABEL } from '../format';

interface Props {
  campaigns: CampaignView[];
  agent?: AgentView;
  onSaved: (agent: AgentView) => void;
  onCancel?: () => void;
}

const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

/** Creates an agent, or edits one's campaigns and verticals when `agent` is given. */
export function AgentEditor({ campaigns, agent, onSaved, onCancel }: Props) {
  const [name, setName] = useState(agent?.name ?? '');
  const [campaignIds, setCampaignIds] = useState<string[]>(agent?.campaigns.map((c) => c.id) ?? []);
  const [verticals, setVerticals] = useState<Vertical[]>(agent?.verticals ?? []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = agent
        ? await api.updateAgent(agent.id, { campaignIds, verticals })
        : await api.createAgent({ name, campaignIds, verticals });
      onSaved(saved);
      if (!agent) {
        setName('');
        setCampaignIds([]);
        setVerticals([]);
      }
    } catch (caught) {
      setError(caught instanceof RequestError ? caught.message : 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="editor" onSubmit={submit}>
      {!agent && (
        <label className="field">
          <span>Nombre</span>
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Laura Pérez" />
        </label>
      )}
      <fieldset className="field">
        <legend>Campañas</legend>
        <div className="chips">
          {campaigns.map((campaign) => (
            <label key={campaign.id} className={`chip ${campaignIds.includes(campaign.id) ? 'is-on' : ''}`}>
              <input
                type="checkbox"
                checked={campaignIds.includes(campaign.id)}
                onChange={() => setCampaignIds((list) => toggle(list, campaign.id))}
              />
              {campaign.name}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="field">
        <legend>Productos / verticales</legend>
        <div className="chips">
          {VERTICALS.map((vertical) => (
            <label key={vertical} className={`chip ${verticals.includes(vertical) ? 'is-on' : ''}`}>
              <input type="checkbox" checked={verticals.includes(vertical)} onChange={() => setVerticals((list) => toggle(list, vertical))} />
              {VERTICAL_LABEL[vertical]}
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn btn--primary" disabled={saving}>
          {agent ? 'Guardar' : 'Crear agente'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}
