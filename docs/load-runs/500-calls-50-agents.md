### 500 llamadas concurrentes · 50 agentes (corrida mx0vltbo)

Configuración: answerTimeoutMs=30000, wrapUpMs=5000, ringGroupSize=5, think=150–900 ms, talk=1000–3000 ms

- 500 webhooks enviados a la vez, respondidos en **2102 ms** (0 errores).
- Todas las llamadas terminaron en 33.8 s.
- Resultados: UNANSWERED (no_agents): 293 · COMPLETED (completed_by_agent): 200 · UNANSWERED (no_answer): 7
- Reclamos: 247 intentos, 200 ganados; rechazados: CALL_ALREADY_TAKEN: 40, CALL_NOT_RINGING: 7.
- **Invariantes:** llamadas con más de una aceptación = 0; agentes en dos llamadas = 0; ofertas aceptadas = 200 = llamadas asignadas = 200.

| Medida | n | p50 | p95 | p99 | máx |
|---|---|---|---|---|---|
| Respuesta del webhook | 500 | 1333 ms | 1948 ms | 2006 ms | 2026 ms |
| Entrega de la oferta (emit → ack) | 247 | 38 ms | 597 ms | 640 ms | 646 ms |
| Entrada → asignación | 200 | 10796 ms | 25285 ms | 26524 ms | 27538 ms |
| Asignación → conexión del proveedor | 200 | 297 ms | 1204 ms | 1516 ms | 1525 ms |
