# Ecomfy · Distribución de llamadas en tiempo real (MVP)

Simulador del reparto de llamadas entrantes de Ecomfy: entra la llamada de un prospecto,
timbra a la vez en los agentes elegibles, el primero que la reclama se la queda, a los
demás se les cancela y todo queda medido. La garantía de que **una llamada se asigna una
sola vez** vive en el backend (Postgres), está probada con 30 pruebas automáticas y con
una prueba de carga de 500 llamadas concurrentes.

- [docs/design.md](docs/design.md): el ciclo de vida de la llamada y las decisiones del enunciado.
- [docs/architecture.md](docs/architecture.md): diagrama de componentes, concurrencia, escalabilidad e integración con Twilio o Telnyx.
- [docs/load-testing.md](docs/load-testing.md): resultados de carga, qué cambió gracias a ellos y dónde se mide la latencia.
- **Reto 1, la estrategia para mejorar la contactabilidad de los leads (incluye la pregunta final): [PDF](docs/reto-1-estrategia.pdf) · [Markdown](docs/reto-1-estrategia.md).**

## Requisitos

- Node.js 20 o superior.
- pnpm 10: `corepack enable`, o `npm i -g pnpm@10`.
- Docker, para Postgres.

## Puesta en marcha

```bash
pnpm bootstrap # instala dependencias, levanta Postgres, migra y carga datos de ejemplo
pnpm dev       # API en http://localhost:4000 y web en http://localhost:5173
```

Abrir **http://localhost:5173**. Los datos de ejemplo son 3 campañas y 5 agentes.

`pnpm bootstrap` crea `apps/api/.env` y `apps/web/.env` a partir de los `.env.example`
si no existen. Los valores de ejemplo funcionan con el `docker-compose.yml` de este
repositorio (Postgres en el puerto **5433**, para no chocar con un Postgres local). Cada
variable está explicada en su `.env.example`.

`pnpm db:reset` deja la base como recién instalada.

## Pruebas

```bash
pnpm test               # 30 pruebas contra un Postgres real (base aparte, ecomfy_test)
pnpm test:repeat        # la suite completa 10 veces seguidas; falla si alguna corrida falla
pnpm test:repeat 20     # o las veces que quieras
pnpm load --calls 500 --agents 500   # con `pnpm dev` corriendo: carga de punta a punta
```

| Archivo | Qué demuestra |
|---|---|
| `scenario-1-simultaneous-accept` | 3 agentes aceptan a la vez: gana 1 y los otros 2 reciben `CALL_ALREADY_TAKEN`. 50 rondas de 10 agentes. Lo mismo por HTTP (un 200 y varios 409). Un agente no puede ganar dos llamadas |
| `scenario-2-high-concurrency` | 500 webhooks simultáneos con 50 agentes: todas asignadas una sola vez, con los invariantes verificados en SQL después de cada ronda |
| `scenario-3-disconnection` | Caída antes de aceptar (margen de 10 s y después se reparte), reconexión dentro del margen, caída después de aceptar, proveedor que no alcanza al ganador |
| `scenario-4-latency` | Marcas de tiempo por salto, por agente, y registro de eventos ordenado |
| `scenario-5-duplicate-webhooks` | Mismo webhook 2 y 20 veces (también concurrentes), misma llamada con otro id de evento, cuelgue repetido, firma falsa |
| `scenario-6-no-agents` | Cola, asignación inmediata cuando aparece un agente, la más antigua primero, `UNANSWERED (no_agents)` a los 30 s |
| `lifecycle` | Recorrido completo, vencimiento, abandono, rechazos, grupo de timbre, wrap-up, recuperación tras un reinicio |

Las pruebas usan un **reloj manual**: "vence a los 30 s" se prueba avanzando el reloj, sin
esperar, y por eso el resultado es el mismo en cada corrida. La concurrencia sí es real:
las promesas corren en paralelo contra Postgres con un pool de 30 conexiones.

## Demo guiada (para la sesión técnica)

1. **Agentes**: abre las 5 consolas (cada una es un socket real como ese agente).
2. **Simulador**: elige *Final Expense · Florida* + *Final Expense* y pulsa **Entra una llamada**.
3. **Agentes**: la llamada timbra en varias consolas a la vez, con la cuenta regresiva de 30 s.
4. **Carrera**: en el panel *Carrera*, pulsa el botón de la llamada. Cada consola manda
   "Aceptar" en paralelo y la tabla muestra un `200` y varios
   `409 CALL_ALREADY_TAKEN`.
5. **Caída**: en una consola que timbra, pulsa **Simular caída**. Pasados 10 s, su oferta
   pasa a los demás (en el Monitor, el recorrido muestra `offer_cancelled · agent_disconnected`).
6. **Webhook duplicado**: marca *Enviar el mismo webhook dos veces*. Entra una sola llamada
   y el indicador *Webhooks duplicados* sube en 1.
7. **Monitor**: pulsa una llamada para ver su recorrido, con los milisegundos de cada evento.

## Stack y por qué

| Pieza | Elección | Por qué |
|---|---|---|
| Lenguaje | TypeScript `strict` en todo el repo | Los estados de la llamada son tipos: una transición mal escrita no compila |
| Estructura | Monorepo pnpm: `apps/api`, `apps/web`, `packages/shared` | Los tipos, esquemas y eventos del socket se definen una vez y los usan los dos lados; un cambio que rompe el contrato falla el typecheck de ambos |
| API | Node 20 + Express 4 + zod | Es el stack que más domino y puedo defender línea por línea. Express alcanza: el cuello de botella medido no es el framework |
| Persistencia | PostgreSQL 16 + Prisma | La asignación única se resuelve con locks de fila y restricciones de la base, verificables con SQL. Prisma da tipos; donde hace falta SQL fino (`SKIP LOCKED`, `ON CONFLICT`, percentiles) uso `$queryRaw` |
| Tiempo real | Socket.io | Reconexión automática, rooms por agente y acks, que son la marca de entrega |
| Front | React 18 + Vite | Un panel interno sin SEO no necesita SSR |
| Pruebas | Vitest contra Postgres real | La concurrencia solo se demuestra contra la base de verdad |

**Lo que decidí no usar, y por qué:**

- **Redis:** con un nodo, Postgres ya garantiza la asignación única y sobrevive a
  reinicios. Redis entra con varios nodos (adaptador de Socket.io y presencia); ver la
  tabla de escalabilidad en `architecture.md`.
- **Colas (BullMQ, Kafka):** los temporizadores viven en la base y un barrido los
  revisa; con un proceso no hace falta otra pieza. Con varios, una cola de jobs diferidos
  o un líder elegido con `pg_try_advisory_lock`.
- **NestJS:** agrega estructura que este tamaño no necesita.

## Decisiones técnicas principales

1. **Lock de fila por llamada + compare-and-set** (`UPDATE … WHERE status='RINGING'`), con
   un orden fijo de locks (llamada → ofertas → agente) y tres índices únicos parciales
   como segunda barrera.
2. **Efectos después del commit:** notificaciones, temporizadores y comandos al
   proveedor se aplican solo si la transacción confirmó.
3. **Aceptar por HTTP, notificar por socket:** respuestas 200/409 explícitas y probables.
4. **Una sola ventana de respuesta de 30 s** desde que entra la llamada, en vez de
   tiempos separados para la cola y el timbre.
5. **Un agente timbra con una llamada a la vez**, y **grupo de timbre adaptativo** (ver
   `design.md`): es la decisión que más movió los números de carga.
6. **Webhooks idempotentes** con `INSERT … ON CONFLICT` sobre (proveedor, id de evento),
   más `provider_call_id` único.
7. **Frontera `TelephonyProvider`:** cambiar o sumar proveedores no toca el motor.

## Supuestos (lo que el enunciado no fija)

- La campaña y el vertical llegan en el webhook. En producción, el número marcado decide
  la campaña mediante una tabla de números.
- La identidad del agente es su id. No hay inicio de sesión (ver limitaciones).
- Ventana de respuesta de 30 s, wrap-up de 5 s, margen de reconexión de 10 s, grupo de
  5. Todo es configurable por variables de entorno.
- Las métricas del panel cubren la última hora.
- El agente elige entre *Disponible* y *Desconectado*; *Ocupado* lo pone el sistema al
  ganar una llamada.

## Implementado y propuesto

| Implementado | Propuesto (no está en el código) |
|---|---|
| Gestión de agentes: crear, listar, estado, campañas, verticales | Inicio de sesión y permisos (JWT, roles de admin y agente) |
| Entrada simulada con webhook firmado, duplicados y ráfagas | Integración real con Twilio o Telnyx (diseño en `architecture.md`) |
| Reparto simultáneo, aceptar y rechazar, cancelación, eventos con marca de tiempo | Buzón o callback cuando una llamada queda `UNANSWERED` |
| Ciclo de vida completo, wrap-up, reconexión, recuperación tras reinicio | Varios nodos: adaptador de Redis para Socket.io y barrido con líder |
| Panel en tiempo real con las métricas pedidas y 10 adicionales | Alertas sobre las métricas (abandono, p95 de entrega) |
| 30 pruebas, repetición N veces y prueba de carga de punta a punta | Pruebas end-to-end del navegador (Playwright) |

## Limitaciones conocidas

- **Sin autenticación:** cualquiera puede aceptar como cualquier agente pasando su id, y
  las rutas `/simulator/*` están abiertas. En producción, JWT para agentes y admins, y el
  simulador solo en desarrollo.
- **Un solo proceso:** la presencia (cuántas pestañas tiene cada agente) se cuenta en
  memoria. Con dos procesos no funcionaría sin Redis.
- **El webhook espera al reparto:** responde cuando la llamada ya está ofrecida. Bajo una
  ráfaga de 500, la respuesta tarda unos 2 s (ver `load-testing.md`). Lo correcto es
  responder al registrar y repartir de forma asíncrona.
- **Webhooks fuera de orden:** un `hangup` que llega antes que su `incoming` se ignora.
- **Si el proveedor no alcanza al ganador**, el agente pasa a *Desconectado* hasta que él
  mismo vuelva a ponerse disponible.
- **Las métricas se calculan con SQL** en cada envío al panel (cada 150 ms si hubo
  cambios). Con mucho volumen convendría pre-agregarlas.
- La interfaz se probó a mano y con capturas, no con pruebas automáticas.

## Para llevarlo a producción

1. Autenticación y autorización, rate limiting en los webhooks, simulador deshabilitado.
2. Webhook asíncrono: registrar, responder 200 y repartir desde un worker.
3. Varios nodos: adaptador de Redis para Socket.io, presencia en Redis, barrido con líder.
4. PgBouncer, réplica de lectura para el panel y métricas pre-agregadas.
5. Observabilidad: OpenTelemetry con trazas por llamada (el `call_events` ya da la
   estructura), alertas sobre abandono, "sin agentes" y p95 de entrega.
6. Proveedor real detrás de `TelephonyProvider`, con números → campaña en una tabla.
7. Retención de `call_events` y `provider_events`, y particionado por fecha.

## Uso de herramientas de IA

Usé **Claude Code (Anthropic)** como asistente durante todo el desarrollo:

- Para leer el enunciado y discutir el enfoque y el stack.
- Para escribir buena parte del código, las pruebas y la documentación, siguiendo las
  decisiones de diseño que tomé y revisé.
- Para investigar el Reto 1 (proveedores, costos, regulación), siempre con las fuentes
  citadas en el documento.

Las decisiones que más pesan (lock de fila en Postgres en vez de Redis, una llamada a la
vez por agente, grupo de timbre adaptativo, aceptar por HTTP) salieron de discutir
alternativas y de medir. Los commits muestran cómo cambiaron al ver los números de carga.
Puedo explicar y defender cada parte del código.

## Estructura

```
apps/api      API, motor de distribución, Socket.io, pruebas y scripts de carga
  src/distribution/   reglas: ofertas, reclamos, ciclo de vida, presencia
  src/providers/      frontera con el proveedor y el simulador firmado
  src/webhooks/       autenticación + deduplicación de callbacks
  src/realtime/       gateway de Socket.io
  src/views/          lecturas del panel y métricas en SQL
  prisma/             esquema, migración (con índices parciales) y seed
  test/               escenarios obligatorios y ciclo de vida
  scripts/            repetición de la suite y prueba de carga
apps/web      Monitor, consolas de agente y simulador (React)
packages/shared       tipos, esquemas zod y eventos del socket compartidos
docs/                 diseño, arquitectura, carga y latencia
```
