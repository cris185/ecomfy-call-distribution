### 500 llamadas concurrentes · 500 agentes (corrida mx0vl8ah)

Configuración: answerTimeoutMs=30000, wrapUpMs=5000, ringGroupSize=5, think=150–900 ms, talk=1000–3000 ms

- 500 webhooks enviados a la vez, respondidos en **3869 ms** (0 errores).
- Todas las llamadas terminaron en 12.4 s.
- Resultados: COMPLETED (completed_by_agent): 500
- Reclamos: 732 intentos, 500 ganados; rechazados: CALL_ALREADY_TAKEN: 232.
- **Invariantes:** llamadas con más de una aceptación = 0; agentes en dos llamadas = 0; ofertas aceptadas = 500 = llamadas asignadas = 500.

| Medida | n | p50 | p95 | p99 | máx |
|---|---|---|---|---|---|
| Respuesta del webhook | 500 | 2297 ms | 3631 ms | 3760 ms | 3797 ms |
| Entrega de la oferta (emit → ack) | 732 | 631 ms | 2758 ms | 2919 ms | 3766 ms |
| Entrada → asignación | 500 | 2475 ms | 8205 ms | 8466 ms | 8570 ms |
| Asignación → conexión del proveedor | 500 | 1902 ms | 2884 ms | 2959 ms | 3016 ms |
