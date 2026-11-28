import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfferPayload } from '@ecomfy/shared';
import { RequestError, api } from '../api';
import { connectSocket, type AppSocket } from '../realtime';

const CANCEL_REASON: Record<string, string> = {
  caller_hung_up: 'el prospecto colgó',
  call_unanswered: 'venció la ventana',
  agent_busy: 'tomaste otra llamada',
  agent_disconnected: 'perdiste la conexión',
  agent_offline: 'te pusiste desconectado',
  bridge_failed: 'el proveedor no te alcanzó',
};

/** One agent's socket: incoming offers (acknowledged on arrival), and what happened to them. */
export function useAgentConsole(agentId: string) {
  const [offers, setOffers] = useState<OfferPayload[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [linked, setLinked] = useState(false);
  const socket = useRef<AppSocket | null>(null);

  const note = useCallback((line: string) => {
    const at = new Date().toLocaleTimeString('es-CO');
    setLog((prev) => [`${at} · ${line}`, ...prev].slice(0, 6));
  }, []);
  const drop = (callId: string) => setOffers((prev) => prev.filter((offer) => offer.callId !== callId));

  useEffect(() => {
    const s = connectSocket({ role: 'agent', agentId });
    socket.current = s;
    s.on('connect', () => {
      setLinked(true);
      api
        .ringingFor(agentId)
        .then(setOffers)
        .catch(() => undefined);
    });
    s.on('disconnect', () => setLinked(false));
    s.on('offer:new', (offer, ack) => {
      ack(true);
      setOffers((prev) => (prev.some((o) => o.callId === offer.callId) ? prev : [...prev, offer]));
    });
    s.on('offer:taken', ({ callId, winnerName }) => {
      drop(callId);
      note(`La tomó ${winnerName}`);
    });
    s.on('offer:cancelled', ({ callId, reason }) => {
      drop(callId);
      note(`Oferta retirada: ${CANCEL_REASON[reason] ?? reason}`);
    });
    return () => {
      s.disconnect();
      socket.current = null;
    };
  }, [agentId, note]);

  const run = async (label: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      if (error instanceof RequestError && error.code === 'CALL_ALREADY_TAKEN') {
        const winner = error.body?.error.details;
        const winnerName = winner && typeof winner === 'object' && 'winnerName' in winner ? String(winner.winnerName) : 'otro agente';
        note(`Llegaste tarde: ya la tomó ${winnerName}`);
      } else {
        note(`${label}: ${error instanceof RequestError ? error.code : 'error'}`);
      }
    }
  };

  return {
    offers,
    log,
    linked,
    accept: (callId: string) =>
      run('Aceptar', async () => {
        await api.accept(callId, agentId);
        drop(callId);
        note('Ganaste la llamada');
      }),
    reject: (callId: string) =>
      run('Rechazar', async () => {
        await api.reject(callId, agentId);
        drop(callId);
      }),
    hangup: (callId: string) => run('Colgar', () => api.hangup(callId, agentId)),
    setStatus: (status: 'AVAILABLE' | 'OFFLINE') => run('Estado', () => api.updateAgent(agentId, { status })),
    cutConnection: () => {
      socket.current?.disconnect();
      note('Conexión cortada (simulada)');
    },
    reconnect: () => socket.current?.connect(),
  };
}
