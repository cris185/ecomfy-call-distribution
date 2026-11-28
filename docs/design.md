# Diseño del motor de distribución

Este documento fija las decisiones antes de escribir código. Lo que cambie durante la
implementación se actualiza aquí, en el mismo commit.

## 1. Ciclo de vida de una llamada

```
RECEIVED ──(hay agentes elegibles)──► RINGING ──(un agente gana el reclamo)──► ASSIGNED ──(el proveedor conecta)──► CONNECTED ──(alguien cuelga)──► COMPLETED
    │                                   │  ▲
    │                                   │  └──(aparece un agente elegible libre)──┐
    └──(nadie elegible)──────────────► QUEUED ◄──(todos rechazaron / se cayeron)───┘

RECEIVED | QUEUED | RINGING ──(vence la ventana de respuesta)──► UNANSWERED
RECEIVED | QUEUED | RINGING ──(el prospecto cuelga)───────────► ABANDONED
ASSIGNED ──(el proveedor no logra conectar al agente)──────────► QUEUED
```

| Estado | Significado |
|---|---|
| `RECEIVED` | El webhook llegó y la llamada quedó registrada. Dura milisegundos. |
| `QUEUED` | Nadie elegible está libre. El prospecto espera (en producción: música). |
| `RINGING` | Hay ofertas abiertas a uno o más agentes al mismo tiempo. |
| `ASSIGNED` | Un agente ganó. Esperando a que el proveedor una las dos piernas. |
| `CONNECTED` | Agente y prospecto hablando. |
| `COMPLETED` | Terminó después de conectar. |
| `UNANSWERED` | Nadie la tomó dentro de la ventana. `end_reason`: `no_agents` si nunca timbró, `no_answer` si timbró. |
| `ABANDONED` | El prospecto colgó antes de que alguien la tomara. |

### Decisiones que el enunciado deja abiertas

- **Ventana de respuesta: 30 s desde que entra la llamada** (`CALL_ANSWER_TIMEOUT_MS`).
  Una sola ventana, no un tiempo de cola más un tiempo de timbre: al prospecto le da
  igual si está "en cola" o "timbrando", lo que mide es cuánto espera. Además impide
  que una llamada oscile para siempre entre `QUEUED` y `RINGING`. Pasados 30 s pasa a
  `UNANSWERED`; en producción ese es el punto donde iría a buzón o a un callback.
- **Tiempo que timbró** = desde el primer `RINGING` hasta que se asigna o termina.
- **Agente ganador:** pasa a `BUSY` en la misma transacción en la que gana. Sus otras
  ofertas abiertas (puede estar recibiendo varias llamadas a la vez) se cancelan.
- **Cuándo vuelve a estar disponible:** al terminar la llamada entra en *wrap-up*
  (`WRAP_UP_MS`, 5 s por defecto) sin dejar de ser `BUSY`, y después pasa a `AVAILABLE`.
  Si al terminar está desconectado, pasa a `OFFLINE`.
- **Cómo termina una llamada:** cuelga el agente (`POST /calls/:id/hangup`) o cuelga el
  prospecto (evento `call.hangup` del proveedor). Ambos son idempotentes.
- **El prospecto cuelga mientras timbra:** `ABANDONED`, se cancelan todas las ofertas y
  cada agente recibe `offer:cancelled`.
- **Un agente se libera mientras una llamada timbra o espera:** se le ofrece de inmediato
  si es elegible, empezando por la llamada más antigua.
- **Rechazo:** un agente que rechaza no vuelve a recibir esa llamada. Si ya no quedan
  ofertas abiertas, la llamada vuelve a `QUEUED` hasta que venza la ventana.
- **Un agente timbra con una sola llamada a la vez, la más antigua primero.** Cada
  llamada suena a la vez en varios agentes (ver el grupo de timbre, más abajo); lo que
  no ocurre es que un agente suene con 500 llamadas a la vez cuando hay cola.
  Razones: un teléfono real suena con una llamada; el reparto es justo (FIFO); y el
  costo de aceptar no crece con la cola. Sin esta regla, con 500 llamadas esperando y
  50 agentes, cada aceptación tendría que retirar 499 ofertas, con riesgo de
  interbloqueos. Un índice único parcial (`call_offers_one_pending_per_agent`) lo
  garantiza en la base. Cuando la oferta de un agente termina (la perdió, la rechazó,
  colgó el prospecto o venció), se le ofrece la siguiente llamada en espera.
- **Grupo de timbre (`RING_GROUP_SIZE`, 5 por defecto) y adaptativo.** Esta es una
  diferencia deliberada con el enunciado, que dice "sonar a todos los agentes
  elegibles":
  - Sin cola, una llamada timbra a la vez en hasta 5 agentes, los que más tiempo llevan
    libres. El primero que acepta gana y los demás reciben `offer:taken`.
  - Con cola (otras llamadas esperando sin nadie que les timbre), cada llamada timbra a
    1 agente, para que los agentes libres se repartan entre todas.
  - Cuando la cola se vacía, las llamadas que ya timbran suman agentes hasta llenar su
    grupo.
  - Con `RING_GROUP_SIZE=0` se timbra a todos los elegibles, como dice el enunciado
    (también se puede usar en la demo).

  Por qué: timbrar a 50 teléfonos por una llamada no la contesta mucho más rápido que
  timbrar a 5 (gana el más rápido de 5 contra el más rápido de 50), pero con cola deja a
  50 agentes ocupados por una sola asignación. Medido con 500 llamadas y 500 agentes:
  el p50 hasta la asignación bajó de 13,8 s a 2,5 s (ver `load-testing.md`).

## 2. Asignación única (concurrencia)

Toda operación que cambia una llamada corre en una transacción que primero toma el
candado de su fila (`SELECT … FOR UPDATE`). El orden de los candados es siempre
**llamada → ofertas → agente**, lo que evita interbloqueos.

Aceptar:

1. Bloquear la llamada. Debe estar en `RINGING`, con la ventana vigente y con una oferta
   `PENDING` para ese agente.
2. `UPDATE calls SET status='ASSIGNED', winner_agent_id=… WHERE id=… AND status='RINGING'`.
3. `UPDATE call_offers SET status='ACCEPTED' … AND status='PENDING'`.
4. `UPDATE agents SET status='BUSY' WHERE id=… AND status='AVAILABLE'`. Si afecta 0 filas
   (el agente ganó otra llamada un instante antes), se hace rollback y la llamada sigue
   timbrando para los demás.
5. Commit. Las demás ofertas pasan a `LOST` y sus agentes reciben `offer:taken`.

Los que llegan después encuentran la llamada en `ASSIGNED` y reciben
`409 CALL_ALREADY_TAKEN`. Dos barreras más en la base de datos, por si el código tuviera
un error: un índice único parcial que permite **una sola oferta `ACCEPTED` por
llamada**, y otro que permite **una sola llamada activa por agente**.

Aceptar va por HTTP y no por el socket: la respuesta 200 o 409 es explícita y se puede
probar. El socket solo empuja notificaciones.

## 3. Webhooks duplicados

`provider_events.provider_event_id` es la clave primaria. Insertar con
`ON CONFLICT DO NOTHING`: si no se insertó nada, el evento ya fue procesado y se responde
200 sin hacer nada más. Además `calls.provider_call_id` es único, por si el proveedor
reenvía la misma llamada con otro id de evento.

## 4. Desconexiones

- **Antes de aceptar:** se marca `connected=false` y empieza un margen de reconexión
  (`RECONNECT_GRACE_MS`, 10 s). No se le ofrecen llamadas nuevas. Si vuelve dentro del
  margen, recibe otra vez sus ofertas abiertas. Si no vuelve, sus ofertas se cancelan,
  pasa a `OFFLINE` y cada llamada afectada sigue con los demás o vuelve a la cola.
- **Justo después de aceptar:** la asignación ya está confirmada en la base, así que se
  mantiene. Con un proveedor real, el audio va por la pierna telefónica y no depende de
  la pestaña del navegador. Al reconectar, el agente recupera su llamada activa. Si el
  proveedor no logra conectar al agente (`bridge` falla), la llamada vuelve a `QUEUED`.

## 5. Temporizadores

Los vencimientos se guardan en la base (`calls.deadline`, `agents.wrap_up_until`,
`agents.disconnected_at`). Un temporizador en memoria solo despierta al barrido, y el
barrido vuelve a verificar contra la base con la fila bloqueada. Si el proceso se
reinicia, el barrido al arrancar recupera todo lo que venció mientras estaba caído.

El motor recibe la hora de un `Clock` inyectado. En las pruebas el reloj es manual y se
avanza a mano, así que una prueba de "vence a los 30 s" corre en milisegundos y da
siempre el mismo resultado.

## 6. Marcas de tiempo (latencia)

| Marca | Dónde se toma |
|---|---|
| `provider_received_at` | La pone el proveedor en el webhook |
| `received_at` | Cuando la API recibe el webhook |
| `offered_at` (por agente) | Cuando el servidor emite la oferta |
| `delivered_at` (por agente) | Cuando el navegador del agente confirma con un ack de Socket.io |
| `responded_at` (por agente) | Cuando llega la aceptación o el rechazo |
| `assigned_at` | Commit de la transacción ganadora |
| `connected_at` | Cuando el proveedor confirma que unió las piernas |

## 7. Proveedor telefónico

`TelephonyProvider` es la frontera: `verifySignature`, `parseWebhook` (traduce el formato
del proveedor a un evento interno), `bridge` y `hangup`. El motor solo conoce eventos
internos (`incoming`, `hangup`, `connected`). `SimulatedProvider` es la única
implementación; Twilio o Telnyx serían otro archivo con la misma interfaz y su ruta
`/webhooks/:provider`.
