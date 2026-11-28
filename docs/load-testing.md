# Carga, concurrencia y latencia

Todas las cifras son de un portátil: Intel i5-11400H, 24 GB de RAM, Windows 11, Postgres 16
en Docker Desktop. El generador de carga, la API y la base corren en la misma máquina, así
que compiten por la CPU: los números son una cota pesimista, no un techo de producción.

## Cómo reproducirlo

```bash
pnpm dev                                    # en otra terminal: API + web
pnpm load --calls 500 --agents 500          # capacidad suficiente
pnpm load --calls 500 --agents 50           # sobrecarga: 10 llamadas por agente
```

`scripts/load-test.ts` es una prueba de punta a punta, no un benchmark del motor:

1. Crea N agentes por la API y abre N sockets reales como esos agentes.
2. Manda las 500 llamadas **a la vez** como webhooks HTTP firmados con HMAC.
3. Cada agente confirma la oferta (ack), "piensa" entre 150 y 900 ms, pide aceptar,
   "habla" entre 1 y 3 s y cuelga. Después cumple el wrap-up de 5 s del servidor.
4. Espera a que todas las llamadas terminen y calcula los percentiles desde la base.
5. Verifica los invariantes en SQL. Si alguno falla, el proceso termina con código 1.

## Resultados

### 500 llamadas · 500 agentes

| Medida | p50 | p95 | p99 | máx |
|---|---|---|---|---|
| Respuesta del webhook | 2297 ms | 3631 ms | 3760 ms | 3797 ms |
| Entrega de la oferta (emit → ack del navegador) | 631 ms | 2758 ms | 2919 ms | 3766 ms |
| Entrada → asignación | 2475 ms | 8205 ms | 8466 ms | 8570 ms |
| Asignación → conexión del proveedor (simulado, 80–400 ms) | 1902 ms | 2884 ms | 2959 ms | 3016 ms |

- 500 de 500 completadas en 12,4 s.
- 732 intentos de aceptar: 500 ganaron y 232 recibieron `CALL_ALREADY_TAKEN`.
- **0 llamadas con más de una aceptación, 0 agentes en dos llamadas, 500 ofertas
  aceptadas = 500 llamadas asignadas.**

### 500 llamadas · 50 agentes (sobrecarga)

| Medida | p50 | p95 | p99 | máx |
|---|---|---|---|---|
| Respuesta del webhook | 1333 ms | 1948 ms | 2006 ms | 2026 ms |
| Entrega de la oferta | 38 ms | 597 ms | 640 ms | 646 ms |
| Entrada → asignación | 10796 ms | 25285 ms | 26524 ms | 27538 ms |
| Asignación → conexión del proveedor | 297 ms | 1204 ms | 1516 ms | 1525 ms |

- 200 completadas, 293 sin respuesta por falta de agentes (`no_agents`) y 7 que vencieron
  mientras el agente decidía (`no_answer`).
- 0 asignaciones duplicadas.

**Por qué 200:** cada agente cumple un ciclo de unos 7,5 s (0,5 s para aceptar + 2 s de
llamada + 5 s de wrap-up). En la ventana de 30 s eso son unas 4 llamadas por agente:
50 × 4 = 200. El sistema atendió exactamente lo que la capacidad humana permitía, y el
resto quedó medido y con su motivo, no perdido. En producción esas 300 llamadas son
callbacks o buzón, y la métrica "Sin agentes elegibles" es la que diría cuántos agentes
faltan en esa campaña.

## Qué cambió gracias a estas mediciones

La primera versión pasaba todas las pruebas de corrección, pero la prueba de carga mostró
tres problemas de rendimiento. Cada cambio está en su propio commit.

| Versión | Entrada → asignación p50 / p95 | Todas terminadas en | Qué se cambió |
|---|---|---|---|
| Grupo fijo de 5 | 12,5 s / 22,1 s | 27,5 s | — |
| + `SKIP LOCKED` | 13,8 s / 22,3 s | 27,5 s | Llamadas simultáneas dejan de esperar por los mismos 5 agentes |
| + grupo adaptativo, priorizar llamadas sin timbre | **2,5 s / 8,2 s** | **12,4 s** | Con cola, cada llamada timbra a 1 agente |

El filtro de "llamadas con lugar en su grupo" se midió entre la segunda y la tercera fila
sin un reporte completo (esa corrida terminó con un error del propio script al limpiar);
el análisis por segundo mostró el mismo ritmo de unas 30 asignaciones por segundo, así
que por sí solo no movió el número. Lo movió combinarlo con el grupo adaptativo.

1. **Todas las llamadas elegían a los mismos agentes.** Ordenadas por "más tiempo libre",
   500 llamadas simultáneas elegían a los mismos 5 y se esperaban en el índice único.
   Solución: `FOR UPDATE SKIP LOCKED`, que es el patrón estándar de colas sobre Postgres.
2. **Los agentes liberados no llegaban a la cola.** Buscaban entre las llamadas más
   antiguas, que ya estaban timbrando con el grupo lleno, y se rendían antes de llegar a
   las que esperaban. Solución: primero las llamadas que nadie está timbrando.
3. **El grupo de 5 desperdicia agentes con cola.** El análisis por segundo mostró unas
   30 asignaciones por segundo después del primer pico: cada llamada ocupaba a 5 agentes
   durante una ronda de unos 0,6 s para asignar a uno solo. Timbrar a 5 da el agente más
   rápido de 5, lo que vale cuando sobran agentes y estorba cuando sobran llamadas.
   Solución: grupo adaptativo.

## Dónde está el límite ahora

La respuesta del webhook (p50 de 2,3 s con 500 a la vez) y la conexión del proveedor
(p50 de 1,9 s, cuando la latencia simulada es de 80 a 400 ms) **no son el motor**: es la
cola delante del pool de 30 conexiones de Postgres y el event loop de un solo proceso
Node compartiendo CPU con 500 sockets del generador. Con 50 agentes, la misma ráfaga
responde en 1,3 s y las ofertas llegan en 38 ms (p50), porque hay menos trabajo
concurrente.

Para producción, en este orden:

1. Responder al webhook apenas se registra la llamada y hacer el reparto de forma
   asíncrona. El proveedor solo necesita saber que la recibimos, y así el tiempo de
   respuesta del webhook no depende de la carga del motor.
2. Varios procesos detrás de un balanceador (con el adaptador de Redis para Socket.io).
   La asignación única no cambia, porque vive en Postgres.
3. PgBouncer en modo transacción y un pool más grande.
4. Separar el generador de carga de la máquina que se mide.

## Prueba de concurrencia en la suite (`pnpm test`)

`scenario-2-high-concurrency.spec.ts` hace lo mismo sin red, contra el motor y un
Postgres real: 500 webhooks simultáneos con 50 agentes. En cada ronda, todos los agentes
que timbran intentan aceptar a la vez, y se verifican los invariantes después de cada
ronda. Resultado típico: 500 webhooks en unos 1,4 s, 11 rondas y 0 duplicados. Corre en
cada `pnpm test` y en cada una de las corridas de `pnpm test:repeat`.

## Latencia: dónde se toma cada marca de tiempo

| # | Marca | Dónde | Qué mide |
|---|---|---|---|
| 1 | `provider_received_at` | En el webhook, puesta por el proveedor | — |
| 2 | `received_at` | Al entrar el webhook a la API | 1→2: red y cola del proveedor (evento `received.providerLatencyMs`) |
| 3 | `offered_at` (por agente) | Al hacer commit la oferta | 2→3: espera por un agente libre |
| 4 | `delivered_at` (por agente) | Al llegar el ack de Socket.io del navegador | 3→4: latencia de notificación, por agente |
| 5 | `responded_at` | Al llegar el aceptar o rechazar | 4→5: tiempo humano de reacción |
| 6 | `assigned_at` | Commit de la transacción ganadora | 2→6: **tiempo hasta la asignación** |
| 7 | `connected_at` | Cuando el proveedor confirma el bridge | 6→7: conexión del proveedor |

Con eso se ve *por qué* un agente recibe tarde: si 3→4 es alto solo para un agente, es su
red o su navegador; si es alto para todos, es el servidor. El panel muestra el p95 de 3→4
y cada llamada tiene su recorrido completo, con los milisegundos de cada evento.

**Cómo lo optimizaría:**

- Medir 3→4 por agente y por región, y alertar cuando el p95 pase de 500 ms.
- No penalizar al agente lento en la carrera: los agentes con mala latencia sostenida
  pueden ir al final del grupo de timbre, en vez de competir en desventaja.
- Mantener la conexión caliente (WebSocket ya abierto, sin long-polling) y servir los
  sockets desde la región del agente.
- En una integración real, la mayor parte de la latencia está en 6→7 (el proveedor
  marca al agente). Usar softphones WebRTC ya registrados, en vez de llamar a un número
  PSTN del agente, ahorra segundos.

Los reportes tal como los escribió el script están en [load-runs/](load-runs/).
