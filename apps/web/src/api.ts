import type {
  AgentView,
  ApiError,
  CallEventView,
  CallView,
  CampaignView,
  CreateAgentInput,
  MetricsView,
  OfferView,
  SimulateCallInput,
  UpdateAgentInput,
} from '@ecomfy/shared';

export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError | null,
  ) {
    super(body?.error.message ?? `HTTP ${status}`);
  }

  get code(): string {
    return this.body?.error.code ?? `HTTP_${this.status}`;
  }
}

async function send<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  const parsed: T = text ? JSON.parse(text) : null;
  if (!response.ok) throw new RequestError(response.status, text ? JSON.parse(text) : null);
  return parsed;
}

export const api = {
  campaigns: () => send<CampaignView[]>('/campaigns'),
  agents: () => send<AgentView[]>('/agents'),
  createAgent: (input: CreateAgentInput) => send<AgentView>('/agents', { method: 'POST', body: input }),
  updateAgent: (id: string, input: UpdateAgentInput) => send<AgentView>(`/agents/${id}`, { method: 'PATCH', body: input }),
  ringingFor: (agentId: string) => send<OfferView[]>(`/agents/${agentId}/offers`),
  calls: (limit = 150) => send<CallView[]>(`/calls?limit=${limit}`),
  callEvents: (callId: string) => send<CallEventView[]>(`/calls/${callId}/events`),
  accept: (callId: string, agentId: string) => send<CallView>(`/calls/${callId}/accept`, { method: 'POST', body: { agentId } }),
  reject: (callId: string, agentId: string) => send<CallView>(`/calls/${callId}/reject`, { method: 'POST', body: { agentId } }),
  hangup: (callId: string, agentId: string) => send<CallView>(`/calls/${callId}/hangup`, { method: 'POST', body: { agentId } }),
  metrics: () => send<MetricsView>('/metrics'),
  simulateCall: (input: Partial<SimulateCallInput> & Pick<SimulateCallInput, 'campaignId' | 'vertical'>) =>
    send<{ deliveries: Array<{ outcome: string; callId?: string }> }>('/simulator/calls', { method: 'POST', body: input }),
  simulateHangup: (callId: string) => send<unknown>('/simulator/hangup', { method: 'POST', body: { callId } }),
};
