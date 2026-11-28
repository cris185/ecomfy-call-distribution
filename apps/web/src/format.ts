import type { AgentStatus, CallStatus, Vertical } from '@ecomfy/shared';

export const CALL_STATUS_LABEL: Record<CallStatus, string> = {
  RECEIVED: 'Recibida',
  QUEUED: 'En cola',
  RINGING: 'Timbrando',
  ASSIGNED: 'Asignada',
  CONNECTED: 'Conectada',
  COMPLETED: 'Completada',
  UNANSWERED: 'Sin respuesta',
  ABANDONED: 'Abandonada',
};

export const AGENT_STATUS_LABEL: Record<AgentStatus, string> = {
  AVAILABLE: 'Disponible',
  BUSY: 'Ocupado',
  OFFLINE: 'Desconectado',
};

export const VERTICAL_LABEL: Record<Vertical, string> = {
  final_expense: 'Final Expense',
  life: 'Life',
  health: 'Health',
  auto: 'Auto',
  home: 'Home',
};

export const shortId = (id: string) => id.slice(0, 8);

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`;
}

export const percent = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)} %`);

export const since = (iso: string | null, now: number) => (iso ? now - new Date(iso).getTime() : null);
