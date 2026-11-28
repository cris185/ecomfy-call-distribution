# Reto 1 · Estrategia para mejorar la contactabilidad de leads

**Para:** equipo de ingeniería y producto de Ecomfy.
**Alcance:** diagnóstico, hipótesis, alternativas, propuesta, arquitectura, costos, métricas y
plan. Las cifras llevan su fuente; donde no hay dato, lo digo y propongo cómo medirlo.
Las fuentes se consultaron el 28 de noviembre de 2026.

> **Tesis.** La contactabilidad no es un número: es el producto de varias probabilidades
> (que se llame rápido, que la llamada llegue, que no la etiqueten, que el prospecto la
> reconozca y que conteste una persona). Cada una la controla un actor distinto. Ecomfy
> controla menos de la mitad del recorrido mientras el agente marque con su propio dialer,
> pero controla las dos palancas con más evidencia a favor: **la velocidad** y **que el
> prospecto sepa quién lo va a llamar**. La propuesta empieza por ahí, instrumenta el
> recorrido para dejar de adivinar, y solo después ofrece telefonía gestionada (números
> con certificación A, reputación y branding) como un producto medido con grupo de control.

**Dónde se responde cada pregunta del enunciado**

| Pregunta | Sección |
|---|---|
| 1. Causas principales | [2](#2-hipótesis-sobre-las-causas-principales) |
| 2. Cómo diagnosticar | [3](#3-cómo-diagnosticaría-por-qué-no-llegan-o-no-se-contestan) |
| 3. Qué solución tecnológica | [5](#5-propuesta-de-solución) y [6](#6-arquitectura-y-componentes) |
| 4. Cómo ayudar a los agentes | [5](#5-propuesta-de-solución) (capa 1 y 2) |
| 5. Servicios, APIs y proveedores | [7](#7-proveedores-y-costos) |
| 6. Seguimiento y medición | [9](#9-métricas-y-sistema-de-medición) |
| 7. Cómo convertirlo en producto | [10](#10-cómo-convertirlo-en-producto) |
| 8. Datos que pediría y supuestos | [12](#12-datos-que-pediría-a-ecomfy-y-supuestos) |
| Pregunta final (30%) | [Al final](#pregunta-final-cómo-subiría-la-contactabilidad-un-30) |

---

## 1. Diagnóstico del problema

### 1.1 El recorrido de una llamada y dónde se puede perder

```mermaid
flowchart LR
  L["Lead entregado<br/>a la Ecomfy App"] --> A["Agente decide<br/>cuándo llamar"]
  A --> D["Dialer del agente<br/>+ número que muestra"]
  D --> O["Proveedor de origen<br/>firma STIR/SHAKEN (A/B/C)"]
  O --> T["Operadora del prospecto<br/>+ motor de analítica<br/>(Hiya · First Orion · TNS)"]
  T --> P["Teléfono del prospecto<br/>etiqueta · bloqueo · app"]
  P --> H["El prospecto decide<br/>contestar"]
  H --> C["Contacto:<br/>persona, no buzón"]
```

| Tramo | Cómo se pierde el contacto | Quién lo controla |
|---|---|---|
| Lead → agente | Se llama tarde, o nunca. El número es inválido, de VoIP, fijo o reasignado | **Ecomfy** (calidad del lead y entrega), **agente** (cuándo llama) |
| Agente → dialer | Se llama a deshoras, demasiadas veces o fuera de las reglas del estado | **Agente**; Ecomfy puede guiarlo |
| Dialer → origen | El número no es del proveedor que firma, así que la llamada sale con nivel B o C | **Agente** y su proveedor |
| Origen → operadora | El motor de analítica marca la llamada como *Spam/Scam Likely* o la bloquea (SIP 603/607/608) | **Terceros** |
| Operadora → teléfono | La app o el ajuste "silenciar desconocidos" la manda al buzón | **Terceros** (el teléfono del prospecto) |
| Teléfono → persona | El prospecto no reconoce el número ni relaciona la llamada con su solicitud | **Ecomfy** (contexto en el funnel), **agente** (identidad) |

### 1.2 La descomposición que usaría para medir

```
Contacto = P(se intenta a tiempo) × P(la llamada se entrega) × P(no se etiqueta ni se bloquea)
         × P(el prospecto contesta | lo que ve en pantalla) × P(contesta una persona, no el buzón)
```

Cada factor tiene una causa distinta, un dueño distinto y una solución distinta. Mejorar un
30% el producto exige saber cuál de los factores es el más bajo. Hoy, con los datos que
describe el enunciado, **no se puede saber**: el resultado de la llamada ocurre en el dialer
del agente, fuera de la plataforma. Por eso el primer entregable es instrumentar
(sección 3).

### 1.3 Lo que sí sabemos con datos independientes

- El 80% de los adultos de EE. UU. no suele contestar llamadas de números desconocidos
  (Pew Research Center, encuesta de julio de 2020, publicada el 14 de diciembre de 2020).
  Es el único dato independiente y sólido que encontré.
- La velocidad importa mucho: en el estudio de InsideSales y MIT (más de 15.000 leads y
  más de 100.000 intentos), contactar en 5 minutos frente a 30 multiplica por 100 las
  probabilidades de contacto. **Cuidado:** es de 2007 y de leads web en general, no de
  seguros. Lo uso para dirección, no para pronosticar.
- Todas las cifras de mejora por branded calling (+23% a +105%) son de los propios
  proveedores, sin grupo de control publicado. **No las uso como pronóstico**: propongo
  medirlas con una prueba A/B propia.
- No encontré ningún dato independiente sobre qué porcentaje de llamadas no se contesta
  por la etiqueta de spam en sí.

---

## 2. Hipótesis sobre las causas principales

Ordenadas por lo que creo que pesa más, con la evidencia y cómo probaría cada una.

| # | Hipótesis | Evidencia a favor | Cómo la confirmo o descarto | Quién la resuelve |
|---|---|---|---|---|
| H1 | **Se llama tarde.** El tiempo entre la entrega del lead y el primer intento es de minutos u horas, no de segundos | Estudio InsideSales/MIT; estudios de Velocify (de proveedor) con +391% de conversión en el primer minuto | Medir en la App el tiempo hasta el primer intento (p50/p90) y cruzarlo con el resultado | Ecomfy (alertas, click-to-call, SLA) y agente |
| H2 | **El prospecto no reconoce el número** ni relaciona la llamada con la solicitud que acaba de hacer | Pew: 80% no contesta desconocidos. TNS (de proveedor): 81% contestaría si la llamada sigue a una acción reciente con la marca | A/B en la página de gracias: con y sin "te llamará [agente] desde [número]" | **Ecomfy** |
| H3 | **Los números de los agentes tienen mala reputación**: volumen alto por número, llamadas cortas, rotación de números, números nuevos sin calentar | Señales que documentan Bandwidth, Hiya y TransUnion (de proveedor). Las operadoras no publican umbrales | Muestra de números de agentes en un servicio de monitoreo, más la prueba de diagnóstico de la sección 3 | Agente; Ecomfy si gestiona los números |
| H4 | **Las llamadas salen con nivel B o C**, porque el dialer muestra números que no pertenecen al proveedor que firma. Sin nivel A no hay branding y la analítica desconfía más | Documentación de Twilio: con números ajenos el máximo es B. ATIS-1000094 exige A para mostrar marca (RCD) | Llamada de prueba del agente a un número de diagnóstico de Ecomfy, que recibe el nivel de certificación | Agente y su proveedor; Ecomfy si gestiona los números |
| H5 | **Lead compartido = prospecto saturado.** Si un lead se vende a varios compradores, el prospecto recibe muchas llamadas, deja de contestar y reporta los números, lo que alimenta las etiquetas | Las quejas son "the most impactful data points" para el etiquetado (Bandwidth, de proveedor) | Comparar la tasa de contacto de leads exclusivos frente a compartidos, y de leads con 1 frente a N compradores | **Ecomfy** (modelo de venta) |
| H6 | **Datos del lead que no sirven**: teléfono inválido, desconectado, reasignado o de VoIP; tráfico de bots | Ecomfy ya filtra fraude, pero no sé si valida el tipo de línea ni si el número está activo | Pasar una muestra por un servicio de lookup (tipo de línea, estado, reasignación) y cruzarlo con los resultados | **Ecomfy** |
| H7 | **Cadencia y horario malos**: demasiados intentos seguidos, a horas en que no contestan, o fuera de las reglas estatales | InsideSales/MIT: efectos fuertes por hora y día. Florida, Oklahoma y Maryland limitan a 3 llamadas cada 24 h | Tasa de respuesta por hora, día y estado con datos propios | Agente; Ecomfy puede imponer reglas en la App |

**Mi apuesta, a confirmar con datos:** H1 y H2 explican la mayor parte, porque afectan a
todos los leads y Ecomfy puede actuar sobre ellas ya. H3 y H4 explican la parte que más
frustra a los agentes (*"me salen como spam"*), pero dependen de la telefonía del agente.

---

## 3. Cómo diagnosticaría por qué no llegan o no se contestan

El problema de fondo es que **Ecomfy no ve el resultado de las llamadas**. Antes de
construir soluciones, construiría estos cuatro instrumentos (2 a 3 semanas):

1. **Registro del primer intento en la App.** Un botón *Llamar* (click-to-call hacia el
   dialer o el teléfono del agente) que registra el instante del intento, y un formulario
   de un toque para el resultado: contestó / buzón / no contesta / número malo / "dice que
   no pidió nada". Con eso se mide H1 y una parte de H5 y H6.
2. **Número de diagnóstico ("Number Health Check").** Un número de Ecomfy al que el agente
   llama una vez desde su dialer. En el webhook de entrada, el proveedor de Ecomfy recibe
   el nivel de STIR/SHAKEN de la llamada (Twilio lo entrega como `StirVerstat`), el número
   que se muestra y su CNAM. El agente recibe al instante un informe: *"tus llamadas salen
   con nivel B porque el número no es de tu proveedor; así no puedes tener branding"*.
   Mide H4 sin tocar el dialer del agente.
3. **Monitoreo de reputación de los números de los agentes**, con su consentimiento:
   consultas a un servicio de reputación (Telnyx cobra $0,10 por consulta) para saber si
   el número aparece como spam en cada operadora. Mide H3.
4. **Validación del lead antes de entregarlo**: tipo de línea (móvil/fijo/VoIP), si la
   línea está activa y si el número fue reasignado. Mide H6, y además es una mejora en sí.

Con eso, en 4 semanas se puede escribir la tabla que hoy no existe: de cada 100 leads,
cuántos se llamaron en menos de 5 minutos, cuántos tenían un número válido, cuántas
llamadas salieron con nivel A, cuántos números estaban etiquetados y cuántos contestaron.

Si además el agente marca desde la App con telefonía de Ecomfy (capa 2), el diagnóstico es
completo y automático: códigos SIP (603 Decline, 607 Unwanted, 608 Rejected, que es como
suelen llegar los bloqueos de la analítica), duración de cada llamada (las de menos de 6 s
son la señal clásica de spam) y detección de buzón.

---

## 4. Qué controla Ecomfy, qué depende del agente y qué de terceros

| Palanca | Ecomfy | Agente | Terceros |
|---|---|---|---|
| Velocidad de entrega del lead y alerta al agente | ✅ | | |
| Tiempo hasta el primer intento | influye (alertas, SLA, ranking) | ✅ decide | |
| Calidad del número del prospecto (validación, reasignado) | ✅ | | |
| Exclusividad del lead / cuántos compradores | ✅ | | |
| Texto del consentimiento (que nombre al vendedor) y su evidencia | ✅ | | |
| Contexto en el funnel: quién llamará y desde qué número | ✅ | aporta su foto y número | |
| Callback o click-to-call iniciado por el prospecto | ✅ | atiende | |
| Reglas de horario y frecuencia por estado | ✅ las puede imponer en la App | ✅ las cumple | regulador |
| Dialer, números, rotación, llamadas por número y día | solo si ofrece telefonía (capa 2) | ✅ | |
| Nivel de STIR/SHAKEN | solo con números propios (capa 2) | su proveedor | ✅ firma el proveedor de origen |
| Etiqueta de spam y bloqueo | influye (quejas, calidad) | influye (patrones de llamada) | ✅ operadora y motor de analítica |
| Branded calling (nombre/logo en pantalla) | solo con capa 2 | o con su propio proveedor | ✅ operadora y modelo de teléfono |
| Que el prospecto conteste | | | ✅ el prospecto |

**Conclusión práctica:** con telefonía del agente, Ecomfy controla la velocidad, el
contexto, la calidad del lead y el cumplimiento. Con telefonía gestionada por Ecomfy
(capa 2) controla también la reputación, la certificación y el branding, a cambio de
operar telefonía y asumir costos y responsabilidad regulatoria.

---

## 5. Propuesta de solución

### Investigación de alternativas (y veredicto)

| Alternativa | Qué aporta | Evidencia | Costo | Complejidad | Veredicto |
|---|---|---|---|---|---|
| **Velocidad (alerta push + click-to-call + SLA)** | Llamar en el primer minuto | Fuerte en dirección (MIT, Velocify), débil para seguros | Bajo | Baja | **Sí, primero** |
| **Contexto en la página de gracias** (agente, foto, número, "te llamará en 5 min") | Que el prospecto reconozca la llamada | Pew + TNS (de proveedor) | Casi cero | Baja | **Sí, primero** |
| **Callback iniciado por el prospecto** (botón llamar / agendar) | Llamadas *entrantes*, que no se etiquetan | Lógica (el prospecto marca); sin estudio en seguros | Bajo | Media; reutiliza el motor de reparto del Reto 2 | **Sí** |
| **Validación del lead** (tipo de línea, activo, reasignado) | Menos intentos inútiles, menos llamadas a números reasignados | Directa: un número malo nunca contesta | ~$0,01 a $0,03 por lead | Baja | **Sí** |
| **Motor de cumplimiento** (horario local, 3 en 24 h, domingos en PA, DNC) | Evita demandas y quejas, que alimentan las etiquetas | Legal (sección 8) | Bajo | Media | **Sí** |
| **Número de diagnóstico + monitoreo de reputación** | Saber si el problema es el número del agente | Directa | $100/mes + $0,10 por consulta (Telnyx) | Baja | **Sí** |
| **Números gestionados con nivel A** (Ecomfy como ISV en un CPaaS) | Certificación A, números estables y calentados | Documentación de Twilio y Telnyx | ~$1 a $1,15 por número/mes + minutos | Media-alta | **Piloto** |
| **Branded calling** | Nombre (y logo) en pantalla | Solo de proveedores (+23% a +105%) | $0,035 a $0,14 por llamada entregada | Media; exige nivel A y KYC por agencia | **Piloto con A/B** |
| **Free Caller Registry / Voice Integrity** | Registrar los números ante los 3 motores | Los propios motores dicen que no garantiza nada | Gratis | Baja | **Sí, con capa 2** |
| **Horario óptimo con IA** | Llamar cuando contestan | Académica en banca (AUC 0,8); en seguros no confirmada | Bajo | Media; necesita datos de resultados | **Después**, cuando haya datos |
| **SMS previo enviado por el agente** a leads comprados | Aviso antes de la llamada | — | ~$0,012 por SMS | — | **No.** Twilio y el ecosistema 10DLC prohíben el consentimiento transferido de un generador de leads (errores 30468 y 30951) |
| **SMS iniciado por el prospecto** (click-to-text) | Canal de texto con consentimiento propio | — | ~$0,012 por SMS | Media | **Después** |
| **Rotación agresiva de números / local presence con números ajenos** | — | Los motores la detectan; Maryland prohíbe mostrar otro número; la FCC estudia limitarla (FCC 26-17) | — | — | **No** |
| **Ringless voicemail / voces artificiales** | — | La FCC lo considera llamada con voz pregrabada (FCC 22-85): requiere consentimiento | — | — | **No** |
| **Dialer predictivo multilínea** | Más intentos por hora | Máximo 3% de abandono; las llamadas abandonadas generan llamadas cortas y silencios, que son señales de spam | — | Alta | **No** (es del agente) |

### La propuesta: "Ecomfy Contact", en tres capas

**Capa 1 · Contacto rápido y con contexto.** Sin telefonía propia, todo dentro de la
plataforma actual:

1. **Entrega en tiempo real con SLA:** notificación push con el lead, botón *Llamar ahora*
   y un contador de "minutos sin primer intento". El agente ve su ranking de velocidad
   frente a los demás.
2. **Página de gracias con identidad:** *"Laura Pérez, agente con licencia en Florida, te
   llamará en los próximos minutos desde el (305) 555-0123"*, con foto y dos botones:
   *Llamar ahora a Laura* y *Prefiero que me llame a las…*.
3. **Callback entrante:** el botón *Llamar ahora* marca un número de Ecomfy que suena en el
   agente asignado, o en un grupo de agentes con el motor de reparto del Reto 2 si el
   asignado no contesta. Es una llamada que el prospecto *inició*, así que no depende de
   etiquetas ni de que reconozca un número.
4. **Validación del lead** antes de entregarlo: tipo de línea, línea activa, número
   reasignado. Si el número es malo, no se cobra el lead o se marca como devolución
   automática.
5. **Motor de cumplimiento en la App:** para cada lead, *"puedes llamar ahora"* o *"podrás
   llamar desde las 8:00 de su hora local"*, con el límite de 3 llamadas cada 24 h en
   Florida, Oklahoma y Maryland y sin domingos en Pennsylvania. Registra las bajas
   ("no me llamen más") y las propaga en menos de 10 días hábiles.
6. **Number Health Check** y monitoreo de reputación para los números que el agente
   registre, con un informe y los pasos para corregir (registro en el Free Caller
   Registry, reclamo ante cada motor, bajar el volumen por número).

**Capa 2 · Telefonía gestionada (Ecomfy Voice), opcional y paga.** El agente llama desde
la App o desde su teléfono, a través de Ecomfy:

- Ecomfy opera como ISV en un CPaaS (Twilio o Telnyx), con un **perfil de empresa por
  agencia** (KYC) para que las llamadas salgan con **nivel A** a nombre de la agencia,
  no de Ecomfy.
- Números locales estables por agente (2 o 3, en sus estados), **calentados** (pocas
  llamadas por día al principio) y con un tope de llamadas por número y día.
- Registro en Voice Integrity o el Free Caller Registry, monitoreo de reputación y
  remediación automática.
- **Branded calling** con el nombre de la agencia y el motivo ("Su cotización de seguro
  de vida"), solo después de medirlo con A/B.
- Datos de cada llamada en tiempo real (SIP, duración, buzón), que alimentan las métricas
  y la capa 3.
- Reutiliza la frontera `TelephonyProvider` del Reto 2: cambiar de CPaaS no toca el
  producto.

**Capa 3 · Inteligencia**, cuando haya 2 o 3 meses de resultados:

- Puntaje de contactabilidad por lead (tipo de línea, estado, fuente, hora de entrada).
- Hora recomendada por lead.
- Cadencia recomendada que respeta las reglas del estado.
- Todo se valida con un experimento contra la regla simple; no se lanza un modelo sin
  grupo de control.

---

## 6. Arquitectura y componentes

```mermaid
flowchart TB
  subgraph Funnel["Funnel de Ecomfy"]
    F["Formulario + consentimiento<br/>(nombra al vendedor)"] --> TY["Página de gracias<br/>identidad del agente + callback"]
  end

  subgraph Core["Plataforma"]
    LV["Validación del lead<br/>lookup: tipo de línea · activo · reasignado"]
    CE["Motor de cumplimiento<br/>horario local · 3/24 h · DNC · bajas"]
    LD["Entrega en tiempo real<br/>push + SLA"]
    CO["Orquestador de contacto<br/>cadencia · próximos intentos"]
    NM["Gestión de números<br/>KYC por agencia · warm-up · topes · branding"]
    RM["Monitor de reputación<br/>jobs diarios + remediación"]
    EV["Bus de eventos de llamada<br/>(lead_delivered, attempt, outcome, sip, duration)"]
    MET["Métricas + experimentos<br/>(asignación A/B, holdout)"]
    ML["Capa 3: puntaje y mejor hora"]
  end

  subgraph Voice["Capa de voz (frontera TelephonyProvider)"]
    TP["Adaptadores Twilio / Telnyx"]
    DIST["Motor de reparto del Reto 2<br/>(callbacks entrantes)"]
  end

  APP["Ecomfy App<br/>click-to-call · resultado en un toque · Health Check"]

  F --> LV --> CE --> LD --> APP
  TY -- "Llamar ahora" --> TP --> DIST --> APP
  APP -- "llamada saliente (capa 2)" --> TP
  CO --> APP
  NM --> TP
  RM --> NM
  TP -- "webhooks: estado, SIP, duración, StirVerstat" --> EV
  APP -- "resultado manual (capa 1)" --> EV
  EV --> MET --> ML --> CO
```

**Decisiones de arquitectura:**

- **El evento es la unidad de verdad.** Todo (entrega del lead, intento, resultado, SIP,
  baja) se publica como evento con su marca de tiempo. Las métricas y los modelos se
  calculan desde ahí; no dependen de la telefonía que use el agente.
- **Cumplimiento antes de la llamada, no después.** El motor de reglas responde "puedes o
  no puedes" en el momento del intento, con la hora local del prospecto y el conteo de
  llamadas de las últimas 24 h.
- **Proveedor detrás de una interfaz** (igual que en el Reto 2): números, llamadas,
  branding y reputación son adaptadores. Permite usar Telnyx para voz y otro proveedor
  para branding si conviene en precio o cobertura.
- **La marca que se muestra es la del agente o su agencia.** Mostrar "Ecomfy" en una
  llamada del agente sería engañoso para el prospecto y riesgoso legalmente.

---

## 7. Proveedores y costos

Precios publicados, en dólares, consultados en noviembre de 2026. Son órdenes de magnitud:
con volumen se negocian.

| Necesidad | Proveedor elegido | Alternativas | Costo | Fuente |
|---|---|---|---|---|
| Validación: tipo de línea | Twilio Lookup Line Type Intelligence | Telnyx ($0,0025 por carrier lookup) | $0,008 por consulta | twilio.com/en-us/lookup/pricing |
| Validación: número reasignado | Twilio Lookup Reassigned Number | FCC Reassigned Numbers Database (precio vigente no confirmado) | $0,02 a $0,0015 por consulta según volumen | ídem |
| Validación: línea activa | Twilio Line Status | — | $0,007 a $0,00385 por consulta | ídem |
| Voz saliente | **Telnyx** | Twilio $0,014; Bandwidth $0,010; Plivo $0,0115 | desde $0,005/min (+$0,002 con Voice API) | telnyx.com/pricing/elastic-sip |
| Números locales | Telnyx | Twilio $1,15; Plivo $0,50 | $1,00 por número al mes | ídem |
| Reputación | Telnyx Number Reputation | Numeracle, First Orion AFFIRM (cotización); CallHippo $3/número | $100/mes + $0,10 por consulta + $1 por remediación | developers.telnyx.com/docs/number-reputation/pricing |
| Registro ante los motores | Free Caller Registry | Twilio Voice Integrity (sin precio publicado) | Gratis | freecallerregistry.com |
| Branded calling | **First Orion INFORM** para el piloto | Twilio $0,12; Hiya $0,14; Telnyx $0,075 + $50/mes por marca | $450/mes por 5.000 llamadas; $0,035 a $0,06 por llamada desde 20.000 | firstorion.com/pricing |
| Grabación (opcional) | Telnyx | Twilio $0,0025/min | $0,002/min | telnyx.com |
| SMS (solo iniciados por el prospecto) | Telnyx | Twilio $0,0083 | $0,004 + cargo de operadora ($0,0035 a $0,005) por SMS | telnyx.com/pricing/messaging |
| 10DLC (si hay SMS) | — | — | ~$46 únicos por marca + $15 por campaña + $1,50 a $10/mes | twilio docs |
| Registro nacional DNC | FTC | — | $85 por código de área al año; 5 gratis; máximo $23.425 (año fiscal 2027) | ftc.gov |

**Por qué Telnyx para la voz y First Orion para el piloto de branding:** Telnyx es la voz
más barata de las publicadas y tiene reputación con precio público; con la frontera de
proveedor, cambiar a Twilio cuesta un adaptador. First Orion es el branding más barato a
volumen y es el motor de T-Mobile. Su cobertura en AT&T y Verizon hay que confirmarla:
llegar a todas las redes puede requerir 3 o 4 registros (AT&T usa TransUnion, no BCID).

### Costo por lead (cálculo propio, orden de magnitud)

Supuestos: 6 intentos por lead repartidos en 3 días, cada intento facturado como 1 minuto
(redondeo por minuto), una conversación de 8 minutos, y el 50% de los intentos en
teléfonos donde el branding se entrega.

| Componente | Capa | Costo por lead |
|---|---|---|
| Validación (tipo de línea + reasignado) | 1 | $0,01 a $0,03 |
| Voz: 6 intentos + 8 min de conversación | 2 | ~$0,10 (Telnyx) a ~$0,20 (Twilio) |
| Números y reputación, prorrateados (3 números por agente, unos 100 leads por agente al mes) | 2 | ~$0,03 a $0,05 |
| Branded calling (3 entregados) | 2 | ~$0,11 (First Orion a volumen) a ~$0,36 (Twilio) |
| **Capa 1** | | **~$0,01 a $0,03** |
| **Capa 2 sin branding** | | **~$0,15 a $0,30** |
| **Capa 2 con branding** | | **~$0,25 a $0,65** |

**Cómo decidir si vale la pena** (sin inventar resultados): si el branding cuesta $0,36
por lead y sube la tasa de contacto en *d* puntos, el costo por contacto adicional es
$0,36 / *d*. Con *d* = 6 puntos, son $6 por contacto adicional. Ecomfy conoce el precio
del lead y cuántos contactos se convierten en venta, así que puede comparar. El piloto A/B
de la sección 11 es lo que da *d*.

---

## 8. Cumplimiento: TCPA, consentimiento, DNC y leyes estatales

No es una sección aparte del producto: el motor de cumplimiento está en el centro del
diseño, porque las quejas y las demandas también empeoran la contactabilidad (las quejas
son la señal que más pesa en el etiquetado).

| Regla | Qué exige | Cómo la incorpora la propuesta |
|---|---|---|
| **TCPA, consentimiento previo expreso por escrito** (47 CFR §64.1200(f)(9)) | Para telemercadeo con marcador automático o voz pregrabada a móviles: un acuerdo escrito y firmado (vale la firma electrónica) que autorice al **vendedor** y al número | El formulario nombra a los vendedores; se guarda la evidencia (registro del formulario) y se entrega con el lead |
| **Regla "uno a uno" de 2023** | **Ya no existe**: el 11th Circuit la anuló el 24 de enero de 2025 (*Insurance Marketing Coalition v. FCC*) y la FCC restauró el texto anterior (DA 25-621) | Legalmente se puede autorizar a varios vendedores, pero menos compradores por lead significa menos llamadas por prospecto, menos quejas y menos etiquetas (H5) |
| **Revocación** (FCC 26-67, en vigor desde el 25 de noviembre de 2026) | Un "STOP" o un "no me llamen" ante una llamada de telemercadeo revoca todo el marketing de ese vendedor; hay que cumplirlo en un máximo de 10 días hábiles; se pueden designar métodos exclusivos si se informan | Baja en un toque en la App; propagación inmediata a todos los canales del vendedor |
| **Horario federal** (§64.1200(c)(1)) | De 8 a.m. a 9 p.m., hora local del destinatario | El motor calcula la hora local desde el código de área y la dirección del lead |
| **Florida** (FTSA §501.059 y §501.616) | De 8 a.m. a 8 p.m. y **máximo 3 llamadas en 24 h** sobre el mismo tema, desde cualquier número. Lectura más defendible: los agentes con licencia están exentos del registro (§501.604(8)), **no** del horario ni del límite. **A confirmar con un abogado** | El límite se cuenta por prospecto y por vendedor, no por número; rotar números no lo reinicia |
| **Oklahoma y Maryland** | De 8 a.m. a 8 p.m., máximo 3 en 24 h. Maryland prohíbe mostrar un número distinto del de origen | Las mismas reglas en el motor; no se ofrece local presence con números ajenos |
| **Pennsylvania** (Act 47 de 2026) | De 9 a.m. a 7 p.m.; nunca en domingo ni en feriados; incluye textos y ringless voicemail | Reglas de calendario por estado |
| **DNC nacional e interna** (§64.1200(c) y (d)) | No llamar a inscritos salvo consentimiento escrito o relación previa; lista interna y bajas en 10 días hábiles | Filtrado antes de entregar el lead; lista interna por vendedor. Cada vendedor necesita su propia suscripción al registro (a validar con un abogado si Ecomfy ofrece el filtrado como servicio) |
| **Números reasignados** (§64.1200(m)) | Safe harbor si se consultó la base de reasignados | Consulta en la validación del lead |
| **SMS** | Un texto es una "llamada" para la TCPA; además, las operadoras **no aceptan consentimiento transferido** de un generador de leads | Solo SMS iniciados por el prospecto o con opt-in propio del agente |

La TCPA no tiene excepción para seguros. Los daños son de $500 por violación, triplicables
si es dolosa. La FTC ya actuó contra un generador de leads de seguros (acuerdo de $45
millones con MediaAlpha, agosto de 2025). Este análisis no reemplaza la revisión de un
abogado especializado.

---

## 9. Métricas y sistema de medición

### La métrica principal

**Tasa de contacto a 72 h** = leads con al menos una conversación con una persona de 30 s
o más dentro de las 72 h desde la entrega ÷ leads entregados.

- **De dónde sale el dato:** en la capa 1, del resultado que marca el agente en la App,
  validado con la duración si el dialer la expone. En la capa 2, automáticamente del
  webhook del proveedor (llamada contestada, sin buzón, duración ≥ 30 s).
- **Por qué 30 s y 72 h:** 30 s separa una conversación de un "equivocado" o un cuelgue.
  72 h cubre la ventana donde se concentra el valor del lead (InsideSales/MIT) y respeta 3
  intentos por día en los estados con límite.

### Métricas de diagnóstico (explican el porqué)

| Métrica | Cómo se calcula | Fuente del dato | Qué hipótesis mide |
|---|---|---|---|
| Tiempo hasta el primer intento | p50 y p90 de (primer intento − entrega del lead) | Evento `attempt` de la App o del proveedor | H1 |
| % de leads llamados en ≤ 5 min | leads con primer intento ≤ 5 min ÷ leads entregados | ídem | H1 |
| Tasa de respuesta por intento | intentos contestados (persona o buzón) ÷ intentos | Proveedor (capa 2) o resultado del agente | H2, H3 |
| % de llamadas cortas | intentos de menos de 6 s ÷ intentos | Proveedor (capa 2) | H3 |
| % de rechazos de red | intentos con SIP 603/607/608 ÷ intentos | Proveedor (capa 2) | H3 |
| % de llamadas con nivel A | llamadas con certificación A ÷ llamadas | Número de diagnóstico (capa 1) o CPaaS (capa 2) | H4 |
| % de números etiquetados | números con etiqueta de spam en alguna operadora ÷ números monitoreados | Servicio de reputación | H3 |
| % de branding entregado | llamadas con marca entregada ÷ llamadas con branding contratado | Proveedor de branding | Costo real del branding |
| Contactos iniciados por el prospecto | callbacks entrantes ÷ leads | Motor de reparto (Reto 2) | H2 |
| % de leads con número inválido | leads con línea inactiva, inválida o reasignada ÷ leads | Lookup | H6 |
| Intentos por contacto | intentos ÷ contactos | Eventos | Eficiencia del agente |
| Tasa de contacto por número de compradores | contacto de leads con 1, 2, 3… compradores | Ventas + eventos | H5 |

### Guardarraíles (que no empeoren)

| Métrica | Cálculo | Umbral de alarma |
|---|---|---|
| Quejas por 1.000 leads | reportes de "no pedí esto" + bajas por queja ÷ leads × 1.000 | Subida sostenida frente a la línea base |
| Tiempo de procesamiento de bajas | p100 de (baja registrada − propagada) | más de 10 días hábiles es un incumplimiento |
| Llamadas bloqueadas por el motor de reglas | intentos bloqueados ÷ intentos | Si sube, el agente busca rodeos: revisar la UX |
| Tasa de devolución de leads | devoluciones ÷ leads vendidos | Debe bajar con la validación |
| Tasa de cita o cotización y de cierre | citas ÷ contactos; ventas ÷ contactos | Que más contactos no sean contactos peores |

### Cómo se mide el efecto (no solo la tendencia)

- **Asignación aleatoria por lead** a variante o control: por ejemplo, página de gracias
  con o sin identidad, o branding sí o no. Por agente cuando la intervención es del
  agente (Ecomfy Voice), con estratificación por estado y vertical.
- **Grupo de control permanente** (5% de los leads sin las mejoras de la capa 1), para
  separar el efecto propio de la estacionalidad y de los cambios en las fuentes de leads.
- **Tamaño de muestra:** para detectar +5 puntos sobre una base de 40% con potencia 80% y
  α = 0,05 hacen falta unos 1.500 leads por brazo (cálculo estándar para dos
  proporciones). Es una escala alcanzable en días si Ecomfy entrega miles de leads por
  semana.
- **Un tablero por capa** con las métricas de diagnóstico, y alertas sobre los
  guardarraíles.

---

## 10. Cómo convertirlo en producto

| Pieza | Para quién | Cómo se cobra (hipótesis a validar) | Por qué |
|---|---|---|---|
| **Capa 1** (velocidad, contexto, callback, validación, cumplimiento, Health Check) | Todos los agentes | **Incluida** en el precio del lead | Sube el valor de cada lead, baja las devoluciones y diferencia a Ecomfy de otros vendedores. El costo es de centavos por lead |
| **Lead verificado** | Agentes que pagan más por calidad | Precio mayor por un lead con número validado, consentimiento con evidencia y comprador único | Monetiza H5 y H6 |
| **Ecomfy Voice** (capa 2) | Agentes y agencias que quieren dejar de "salir como spam" | Suscripción por agente (números, reputación, Health Check continuo) + minutos con margen | Reemplaza el dialer o convive con él; Ecomfy capta datos de resultado que hoy no ve |
| **Branded calling** | Dentro de Ecomfy Voice | Por llamada con marca entregada, con margen sobre el proveedor | Solo si el A/B muestra efecto; si no, no se vende |
| **Inteligencia** (capa 3) | Agentes con volumen | Incluida en Ecomfy Voice | Funciona mejor con más datos, así que refuerza la suscripción |

**Riesgos de producto:**
- Que los agentes no adopten la App para llamar. Mitigación: el click-to-call funciona con
  cualquier dialer y la capa 2 es opcional.
- Que Ecomfy pase a ser responsable de la telefonía. Implica KYC por agencia y
  cumplimiento como originador de llamadas; requiere revisión legal antes de la capa 2.
- Que el branding no se entregue en la mitad de los teléfonos (modelos y versiones de
  sistema operativo no soportados). Se mide en el piloto con el % de branding entregado.

---

## 11. Plan de implementación y priorización

Criterio: primero lo que afecta a todos los leads, depende solo de Ecomfy y además mide;
después lo que exige telefonía propia; al final lo que necesita datos acumulados.

| Fase | Semanas | Qué se entrega | Cómo se sabe que funcionó |
|---|---|---|---|
| **0. Instrumentar y medir la línea base** | 1 a 3 | Registro del primer intento y del resultado en la App; validación del lead en modo sombra (mide, no filtra); número de diagnóstico; muestra de reputación de 200 números de agentes | Existe la tabla del recorrido (sección 3) y la tasa de contacto a 72 h de 4 semanas |
| **1. Capa 1 con grupo de control** | 3 a 8 | Push + click-to-call + SLA; página de gracias con identidad; callback entrante por el motor de reparto; validación activa; motor de cumplimiento | A/B contra el 5% de control: tasa de contacto, tiempo al primer intento, quejas |
| **2. Piloto de Ecomfy Voice** | 8 a 16 | KYC por agencia y números con nivel A en un CPaaS para 20 a 30 agentes voluntarios; warm-up y topes; reputación; luego branding en A/B por agente | Nivel A ≥ 95% de las llamadas; tasa de respuesta frente a agentes comparables; costo por contacto adicional |
| **3. Inteligencia** | 16 en adelante | Puntaje de contactabilidad y hora recomendada; cadencia que respeta las reglas | A/B contra la regla simple |

| Componente | Complejidad | Dependencias | Riesgo principal |
|---|---|---|---|
| Registro de intentos y resultados en la App | Baja | Equipo de la App | Que el agente no marque el resultado (mitigación: un toque, y automático en la capa 2) |
| Página de gracias con identidad | Baja | Funnel | Que el agente asignado no llame en el tiempo prometido (hay que cumplir lo que se promete) |
| Callback entrante | Media | Motor de reparto (Reto 2), números | Fuera de horario: mandar a buzón o agendar |
| Validación del lead | Baja | API de lookup | Falsos positivos de VoIP legítimos |
| Motor de cumplimiento | Media | Datos de ubicación del lead | Reglas que cambian: deben ser configuración, no código |
| Number Health Check y reputación | Baja | CPaaS | Que el agente no quiera exponer sus números |
| Ecomfy Voice | Alta | CPaaS, KYC, legal | Responsabilidad como originador; adopción |
| Branded calling | Media | Nivel A, KYC por marca | Cobertura parcial por operadora y modelo de teléfono |
| Capa 3 | Media | 2 a 3 meses de resultados | Sesgo: el modelo aprende de las decisiones actuales de los agentes |

---

## 12. Datos que pediría a Ecomfy y supuestos

### Datos que pediría

1. **Embudo:** leads entregados por mes, por vertical, estado y fuente; tasa de contacto
   actual (si existe una definición); tasas de cita y de cierre.
2. **Tiempos:** distribución del tiempo hasta el primer intento, por agente.
3. **Intentos:** cuántos por lead y cómo se reparten en el tiempo.
4. **Resultados:** contestó / buzón / sin respuesta / número malo / rechazada; duración de
   las llamadas (% de menos de 6 y de menos de 15 s), si algún agente puede exportarla.
5. **Telefonía de los agentes:** qué dialers y proveedores usan; cuántos números y de
   quién; si rotan o usan local presence; llamadas por número y día.
6. **Consentimiento:** el texto exacto del formulario, a quién nombra, cuántos compradores
   recibe cada lead y la herramienta de evidencia.
7. **Calidad del lead:** % de teléfonos inválidos, VoIP o reasignados si ya hay lookup;
   tasa de devoluciones y sus motivos.
8. **Riesgo:** quejas, cartas o demandas por TCPA o leyes estatales en los últimos 24 meses.
9. **App:** qué hace hoy (push, click-to-call, registro de resultados) y su adopción.
10. **Llamadas en vivo frente a leads:** la tasa de cierre de las transferencias en vivo
    comparada con la de los leads dimensiona cuánto vale resolver el contacto.

### Supuestos mientras no los tengo

- Los agentes llaman con dialers y números propios, y Ecomfy no ve el resultado de las
  llamadas (lo dice el enunciado).
- Una parte relevante de los leads se vende a más de un comprador.
- La tasa de contacto actual ronda el 30% a 50%. **Es un supuesto de trabajo, no un
  dato:** las cifras publicadas por vendedores de leads van del 15% al 80% y no tienen
  metodología. La primera tarea es medirla.
- Ecomfy entrega miles de leads por semana, suficientes para experimentos de unas semanas.
- La Ecomfy App puede enviar notificaciones push y registrar eventos.
- Las interpretaciones legales de este documento (por ejemplo, la exención parcial de
  Florida) deben confirmarse con un abogado especializado antes de convertirlas en reglas
  del producto.

---

## Pregunta final: cómo subiría la contactabilidad un 30%

**El número de partida.** Mediría el 30% sobre la **tasa de contacto a 72 h**: leads con al
menos una conversación con una persona de 30 s o más dentro de las 72 h desde la entrega,
dividido por los leads entregados. La línea base sería el promedio de las **4 semanas de la
fase 0**, por vertical y estado, porque hoy ese número no existe en la plataforma. Un 30%
es **relativo**: si la base es 40%, la meta es 52%. Lo mediría contra un **grupo de control
del 5% de los leads** que no recibe las mejoras, para no atribuirme la estacionalidad ni un
cambio en las fuentes de leads.

**Qué desarrollaría primero.** Las tres cosas que dependen solo de Ecomfy y que atacan las
dos causas con más evidencia:

1. **Velocidad:** push en tiempo real, *Llamar ahora* en un toque, el reloj de "minutos sin
   primer intento" y el ranking de velocidad entre agentes. El objetivo es que el 80% de los
   leads tenga un intento en menos de 5 minutos.
2. **Identidad y callback:** la página de gracias dice quién va a llamar, desde qué número y
   en cuánto tiempo, y ofrece *Llamar ahora* al agente. Esa llamada entra por el motor de
   reparto del Reto 2: si el agente asignado no contesta, suena en otros agentes de la
   campaña. Convierte parte del problema saliente en llamadas entrantes, que no se etiquetan.
3. **Validación del lead:** descartar o marcar números inválidos, de VoIP o reasignados
   antes de entregarlos. No sube la tasa de los agentes por sí sola, pero quita del
   denominador los leads que nunca iban a contestar y le ahorra intentos al agente.

**Cómo lo implementaría.** Fase 0 de 3 semanas para instrumentar y medir; después, cada
pieza detrás de un interruptor, asignada al azar por lead, una a la vez, para saber cuánto
aporta cada una. Las tres juntas caben en unas 5 semanas de un equipo pequeño, porque no
requieren telefonía propia.

**Qué mediría.** La tasa de contacto a 72 h por brazo del experimento; el p50 y el p90 del
tiempo hasta el primer intento; los contactos iniciados por el prospecto; el % de leads con
número inválido. Como guardarraíles: quejas por 1.000 leads, devoluciones y tasa de cita por
contacto, para que más contactos no sean contactos peores.

**Por qué en este orden.** Porque es lo que **Ecomfy controla**, afecta a todos los leads,
cuesta centavos por lead y además produce los datos que faltan para decidir lo siguiente.
Si después de esto la descomposición muestra que el cuello de botella es la reputación o la
certificación de los números (H3 y H4), el siguiente paso es el piloto de Ecomfy Voice con
números de nivel A y branding, medido con A/B por agente. Si no lo es, no hace falta
invertir en telefonía propia. **No prometo el 30%:** prometo saber en 8 semanas cuánto
aporta cada palanca y en qué gastar la siguiente.

---

### Fuentes principales

- Pew Research Center, *Most Americans don't answer cellphone calls from unknown numbers* (14 de diciembre de 2020): https://www.pewresearch.org/short-reads/2020/12/14/most-americans-dont-answer-cellphone-calls-from-unknown-numbers/
- Oldroyd y Elkington, InsideSales.com/MIT, *Lead Response Management Study* (2007): https://www.mortech.com/hs-fs/hub/25649/file-13535879-pdf/docs/mit_study.pdf
- *Insurance Marketing Coalition v. FCC*, 11th Cir. (24 de enero de 2025), resumen: https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule ; FCC DA 25-621: https://docs.fcc.gov/public/attachments/DA-25-621A1.txt
- FCC 26-67 (revocación del consentimiento, en vigor el 25 de noviembre de 2026): https://www.pierceatwood.com/alerts/fcc-revises-tcpa-opt-out-rules-changes-take-effect-november-25-2026 ; https://commlawgroup.com/2026/fccs-new-tcpa-consent-revocation-rules-on-category-specific-opt-outs/
- 47 CFR §64.1200: https://www.law.cornell.edu/cfr/text/47/64.1200
- Florida §501.616 y §501.604: https://florida.public.law/statutes/fla._stat._501.616 ; https://www.kixie.com/sales-blog/florida-telemarketing-laws/
- Maryland Stop the Spam Calls Act (Ch. 413 de 2023): https://mgaleg.maryland.gov/2023RS/chapters_noln/Ch_413_sb0090E.pdf
- FTC, tarifas del registro DNC 2027: https://www.ftc.gov/news-events/news/press-releases/2026/08/ftc-announces-2027-telemarketer-fees-access-national-do-not-call-registry
- Twilio: Voice Integrity, SHAKEN/STIR, Branded Calling y precios: https://www.twilio.com/docs/trust-hub/registrations/voice-integrity ; https://www.twilio.com/docs/voice/trusted-calling-with-shakenstir ; https://www.twilio.com/en-us/voice/pricing/us ; https://www.twilio.com/en-us/lookup/pricing
- Twilio, prohibición de consentimiento transferido (error 30468): https://www.twilio.com/docs/api/errors/30468
- Telnyx, precios de voz, números y reputación: https://telnyx.com/pricing/elastic-sip ; https://developers.telnyx.com/docs/number-reputation/pricing
- First Orion, precios de INFORM: https://firstorion.com/pricing/ ; Hiya: https://www.hiya.com/products/connect/pricing
- Bandwidth, señales de etiquetado: https://www.bandwidth.com/support/en/articles/12823054-what-can-i-do-if-my-calls-are-improperly-labeled-as-spam-or-scam
- Free Caller Registry: https://www.freecallerregistry.com/fcr/
- FCC 22-85 (ringless voicemail): https://www.govinfo.gov/content/pkg/FR-2022-12-14/html/2022-26673.htm
- TNS, encuesta de branded calling (mayo de 2025, de proveedor): https://tnsi.com/wp-content/uploads/2025/05/CM_BrandedCallingSurveyAllIndustrieseBook_US_MAY2025.pdf
