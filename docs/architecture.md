# Arquitectura

## Diagrama de componentes

```mermaid
flowchart LR
  subgraph Carrier["Proveedor telefónico"]
    SIM["Simulador<br/>(SimulatedProvider)"]
    TW["Twilio / Telnyx<br/>(futuro)"]
  end

  subgraph API["apps/api · Node + Express (un proceso)"]
    WH["WebhookService<br/>firma · parseo · dedupe"]
    ENG["DistributionService<br/>ofertas · reclamos · ciclo de vida"]
    SW["Sweeper + TimerScheduler<br/>vencimientos · wrap-up · gracia"]
    GW["SocketGateway<br/>Socket.io · presencia · acks"]
    REST["REST<br/>agentes · llamadas · métricas · simulador"]
    VIEWS["Views + MetricsReader<br/>(SQL)"]
  end

  PG[("PostgreSQL<br/>fuente de verdad<br/>row locks · índices únicos parciales")]

  subgraph WEB["apps/web · React"]
    MON["Monitor"]
    CON["Consolas de agente"]
    SIMUI["Simulador"]
  end

  SIM -- "POST /webhooks/simulated<br/>HMAC-SHA256" --> WH
  TW -. "POST /webhooks/twilio" .-> WH
  WH --> ENG
  ENG -- "transacciones<br/>SELECT … FOR UPDATE" --> PG
  SW --> ENG
  ENG -- "efectos después del commit" --> GW
  ENG -- "bridge / hangup" --> SIM
  GW -- "offer:new (con ack)<br/>offer:taken · offer:cancelled" --> CON
  GW -- "call/agent/metrics:updated<br/>(agrupados cada 150 ms)" --> MON
  CON -- "POST /calls/:id/accept · reject · hangup" --> REST
  SIMUI -- "POST /simulator/*" --> REST
  MON -- "carga inicial" --> REST
  REST --> ENG
  REST --> VIEWS
  VIEWS --> PG
```

## Recorrido de una llamada

```mermaid
sequenceDiagram
  participant P as Proveedor
  participant W as WebhookService
  participant E as Motor
  participant DB as Postgres
  participant G as Gateway
  participant A as Agentes A, B, C
  P->>W: call.incoming (firmado)
  W->>DB: INSERT provider_events ON CONFLICT (dedupe)
  W->>E: ingest
  E->>DB: INSERT call · elegir agentes FOR UPDATE SKIP LOCKED · INSERT offers
  E->>G: (después del commit) ofrecer a A, B, C
  G->>A: offer:new ×3
  A-->>G: ack (delivered_at)
  par los tres aceptan a la vez
    A->>E: POST accept (A)
    A->>E: POST accept (B)
    A->>E: POST accept (C)
  end
  E->>DB: A toma el lock de la fila de la llamada → RINGING→ASSIGNED, oferta ACCEPTED, agente BUSY
  Note over E,DB: B y C esperan el lock, leen ASSIGNED → 409 CALL_ALREADY_TAKEN
  E->>G: offer:taken a B y C · B y C quedan libres para la siguiente llamada
  E->>P: bridge(A)
  P->>W: call.connected
  W->>E: ASSIGNED → CONNECTED
```

## Cómo responde cada aspecto que pide el enunciado

### Backend

Un solo proceso Node con Express. El motor (`src/distribution/`) es un conjunto de
operaciones que reciben `Ctx` (Prisma, reloj, configuración) y un acumulador de
`Effects`. Cada operación cambia la base dentro de una transacción y anota lo que debe
pasar afuera (notificar, programar un temporizador, pedir un bridge, ofrecer la
siguiente llamada a un agente liberado). El servicio aplica esos efectos **solo después
del commit**: nadie recibe la noticia de un cambio que se deshizo.

| Carpeta | Responsabilidad |
|---|---|
| `distribution/` | Reglas de negocio: ofertas, reclamos, ciclo de vida, presencia, barrido |
| `providers/` | Frontera con el proveedor telefónico (`TelephonyProvider`) y el simulador |
| `webhooks/` | Autenticación, parseo y deduplicación de los callbacks del proveedor |
| `realtime/` | Socket.io: rooms por agente y monitor, acks de entrega, presencia |
| `views/` | Lecturas para el panel: vistas de llamadas y agentes, métricas en SQL |
| `http/` | Rutas REST y manejo de errores (`DomainError` → código HTTP) |

### Comunicación en tiempo real

Socket.io sobre WebSocket. Las ofertas van a la room del agente con
**acknowledgement**: el navegador confirma al recibirla y esa confirmación es
`delivered_at`, la marca que permite medir la latencia de notificación por agente. El
monitor no recibe cada cambio por separado: el gateway marca llamadas y agentes como
"sucios" y cada 150 ms empuja las vistas actualizadas y las métricas. Con 500 llamadas a
la vez son unos pocos mensajes por segundo, no miles. El navegador, a su vez, agrupa los
deltas por frame de animación.

Aceptar, rechazar y colgar van por HTTP, no por el socket: la respuesta 200/409 es
explícita, se puede probar con `supertest` y no depende de que el socket esté vivo.

### Persistencia

PostgreSQL es la única fuente de verdad, incluidos los vencimientos (`calls.deadline`,
`agents.wrap_up_until`, `agents.disconnected_at`). Tablas:

| Tabla | Para qué |
|---|---|
| `agents`, `campaigns`, `agent_campaigns` | Agentes, estado, presencia, campañas y verticales |
| `calls` | Una fila por llamada, con todas las marcas de tiempo del recorrido |
| `call_offers` | Una fila por (llamada, agente) que timbró, con su resultado |
| `call_events` | El registro ordenado de todo lo que le pasó a la llamada |
| `provider_events` | Cada webhook visto, una vez, con su contador de duplicados |

### Manejo de concurrencia

1. **Lock de fila por llamada.** Toda operación sobre una llamada empieza con
   `SELECT … FOR UPDATE`. Las aceptaciones simultáneas se forman en el lock; la primera
   cambia `RINGING → ASSIGNED` y las demás leen `ASSIGNED` y reciben 409.
2. **Orden fijo de locks:** llamada → ofertas → agente. Evita interbloqueos.
3. **Compare-and-set en el agente:** `UPDATE agents SET status='BUSY' WHERE status='AVAILABLE'`.
   Si ganó otra llamada un instante antes, se hace rollback y la llamada sigue timbrando.
4. **Índices únicos parciales** como segunda barrera, por si el código tuviera un error:
   una sola oferta `ACCEPTED` por llamada, una sola llamada viva por agente, una sola
   oferta `PENDING` por agente.
5. **`FOR UPDATE SKIP LOCKED`** al elegir agentes y llamadas en espera: bajo carga, cada
   transacción toma filas libres en vez de esperar a las mismas.

### Control de estados

El ciclo de vida y sus decisiones están en [design.md](design.md). Las transiciones se
hacen solo con `UPDATE … WHERE status = <estado esperado>` dentro del lock, así que una
transición inválida no cambia nada.

### Manejo de errores y desconexiones

- **Proveedor:** firma HMAC verificada en tiempo constante; un payload inválido es 400;
  si procesar un webhook falla por un error inesperado, se borra su registro de
  deduplicación para que el reintento del proveedor sí se procese.
- **Agente:** margen de reconexión de 10 s; al vencer, sus ofertas pasan a los demás.
  Si el proveedor no alcanza al ganador, la llamada vuelve a timbrar a los que perdieron.
- **Servidor:** los vencimientos viven en la base. Al arrancar, el proceso marca a todos
  como desconectados (nadie tiene socket todavía) y el barrido cierra lo que venció
  mientras estaba caído. Hay una prueba que lo demuestra con un segundo contenedor.
- **Monitor:** al reconectar, recarga todo por REST, porque los deltas enviados mientras
  estaba desconectado se perdieron.

### Escalabilidad

Hoy: un proceso, un Postgres. Las pruebas de carga ([load-testing.md](load-testing.md))
muestran 0 asignaciones duplicadas con 500 llamadas concurrentes y dónde está el límite
en este equipo: el pool de conexiones y el event loop de un solo proceso.

Para varios nodos, lo que cambia y lo que no:

| Pieza | Un nodo (hoy) | Varios nodos |
|---|---|---|
| Asignación única | Lock de fila en Postgres | **No cambia**: el lock está en la base, no en el proceso |
| Deduplicación de webhooks | `ON CONFLICT` en Postgres | No cambia |
| Socket.io entre nodos | En memoria | `@socket.io/redis-adapter`: un agente conectado al nodo A recibe la oferta emitida por el nodo B |
| Presencia (cuántas pestañas tiene un agente) | Contador en memoria | Conjunto en Redis con TTL, o un heartbeat en la base |
| Temporizadores | `setTimeout` + barrido cada segundo | Igual, pero el barrido lo corre un solo líder (`pg_try_advisory_lock`) o una cola con jobs diferidos (BullMQ) |
| Lecturas del panel | Postgres primario | Réplica de lectura, o métricas pre-agregadas |
| Particionado | — | Por campaña: las llamadas de una campaña solo compiten por sus agentes |

Por qué no Redis en el MVP: con un nodo, Postgres ya garantiza la asignación única con
un lock que sobrevive a reinicios y que las pruebas pueden verificar con SQL. Un lock en
Redis (`SET NX`) agregaría una segunda fuente de verdad que hay que mantener consistente
con la base, sin que ningún escenario del MVP lo necesite.

## Integración con un proveedor real

`src/providers/telephony-provider.ts` es la frontera. El motor solo conoce
`IncomingCall`, `ProviderEvent` (`incoming`, `hangup`, `connected`) y dos comandos
(`bridge`, `hangup`). Nada de Twilio cruza esa línea.

Agregar Twilio sería un archivo `twilio-provider.ts` más su registro en el contenedor:

| Método | Twilio | Telnyx |
|---|---|---|
| `verifySignature` | `X-Twilio-Signature` (HMAC-SHA1 de URL + parámetros) | Firma ed25519 (`telnyx-signature-ed25519`) |
| `parseWebhook` | `CallSid`, `From`, `To`, `CallStatus` → `ProviderEvent`; el número marcado (`To`) decide la campaña con una tabla de números | `call.initiated`, `call.answered`, `call.hangup` de Call Control |
| Mientras timbra | TwiML `<Enqueue>` o una conferencia con música de espera | `answer` + `playback_start` |
| `bridge` | Mover la llamada a una conferencia y marcar al agente (`<Dial><Client>` o su número) | `transfer` o `bridge` de Call Control |
| `hangup` | `calls(sid).update({ status: 'completed' })` | `hangup` de Call Control |

Para que Ecomfy pueda tener varios proveedores a la vez, `calls.provider` ya guarda de
dónde vino cada llamada y los comandos se envían al proveedor de esa llamada. La ruta es
`/webhooks/:provider`. Cambiar de proveedor no toca el motor, las pruebas ni el panel.
