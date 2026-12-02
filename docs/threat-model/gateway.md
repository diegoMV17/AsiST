# Modelo de amenazas del gateway (STRIDE)

| Campo | Valor |
| --- | --- |
| Tarea | F1-T07 |
| Estado | Borrador para revisión de diego |
| Método | STRIDE por elemento y por flujo, sobre el diagrama de flujo de datos del gateway |
| Alcance | `gateway/` en la fase 1 (proxy hacia `legacy/servidor`) y su evolución hasta la fase 5 (verificación JWT, servicios nuevos, circuit breaker) |
| Modelo del sistema | [sistema.md, sección 5.2](sistema.md#52-gateway-gw). Este archivo detalla y amplía las filas `GW-*`; los IDs existentes se conservan |
| Requisitos | [Requisitos de seguridad ASVS nivel 2](../security/requisitos.md) y OWASP API Security Top 10 (2023) |
| Lo implementan | F1-T04 (gateway base), F1-T05 (tabla de rutas), F2-T07 (verificación JWT), F4-T05 (WebSocket hacia chat), F5-T02 (timeouts y circuit breaker) |

## 1. Qué hace el gateway y qué no

El gateway es la **única entrada pública** de AsiST. Recibe HTTPS y WSS del cliente Expo y reenvía cada petición a un destino de una tabla cerrada de rutas.

Hace: Helmet, CORS con lista blanca, rate limit, límite de tamaño y de tipo de contenido, borrado de cabeceras internas, id de correlación, log de acceso, `/health`, proxy HTTP y WebSocket, y (desde F2-T07) verificación del JWT RS256.

No hace: lógica de negocio, lectura del body para decidir, consultas a bases, autorización por dueño o pertenencia (eso es de cada servicio, ADR 0002). **El gateway es una barrera más, no la única**: cada servicio repite la verificación del token.

## 2. Activos que protege el gateway

| Activo | Por qué importa en el gateway |
| --- | --- |
| Disponibilidad de toda la API | Si el gateway cae, cae todo; es el punto único de entrada |
| Red privada de servicios | El gateway es el único componente con acceso a ella desde internet; un proxy mal configurado la expone (SSRF) |
| Tokens de acceso en tránsito | Pasan por el gateway en cada petición; un log descuidado los filtra |
| Identidad del usuario | El gateway decide qué cabeceras llegan a los servicios; una cabecera inyectada podría suplantar a alguien |
| Configuración de rutas | Define qué partes del sistema son públicas |
| Logs de acceso | Única traza de quién llamó qué; contienen IP y `sub` del usuario |

## 3. Diagrama de flujo de datos

```mermaid
flowchart LR
  subgraph Z0["Zona 0: Internet (no confiable)"]
    APP["Cliente Expo"]
    WEB["Navegador / origen web"]
    ATK["Atacante"]
  end

  subgraph Z1["Zona 1: borde público"]
    LB["Balanceador / TLS<br/>del proveedor"]
    subgraph GW["gateway"]
      direction TB
      M1["1. Endurecimiento:<br/>Helmet, métodos, tamaño,<br/>Content-Type, rutas normalizadas"]
      M2["2. Limpieza de cabeceras<br/>e id de correlación"]
      M3["3. CORS y rate limit"]
      M4["4. Verificación JWT<br/>(desde F2-T07)"]
      M5["5. Proxy por tabla de rutas<br/>HTTP y WebSocket"]
      CFG[("routes.config<br/>(versionado, validado al arrancar)")]
      M1 --> M2 --> M3 --> M4 --> M5
      CFG -. "solo al arrancar" .-> M5
    end
  end

  subgraph Z2["Zona 2: red privada"]
    LEG["legacy/servidor<br/>(fases 1 a 3)"]
    AUTH["auth-service<br/>+ JWKS"]
    CORE["core-service"]
    CHAT["chat-service"]
  end

  APP -- "HTTPS / WSS + Bearer" --> LB
  WEB -. "HTTPS con Origin" .-> LB
  ATK -. "HTTPS / WSS" .-> LB
  LB -- "HTTP + X-Forwarded-For" --> M1
  M5 -- "HTTP /api/* (fase 1)" --> LEG
  M5 -- "HTTP /api/auth, /api/users" --> AUTH
  M5 -- "HTTP /api/vehicles, /api/trips, /api/bookings" --> CORE
  M5 -- "HTTP + WS /api/chat, /socket.io" --> CHAT
  M4 -- "GET JWKS (caché)" --> AUTH
```

Límites de confianza que cruza el gateway (IDs de [sistema.md](sistema.md#3-diagrama-de-flujo-de-datos-y-límites-de-confianza)):

| ID | Límite | Qué controla el gateway en ese cruce |
| --- | --- | --- |
| LC1 | Internet → gateway | Todo lo de la sección 6: entrada no confiable, sin excepción |
| LC2 | Gateway → servicios | Solo destinos de la tabla; solo cabeceras permitidas; los servicios no confían en el gateway para la identidad |
| LC6 | Gateway → `legacy/servidor` | Solo los prefijos del legado que se acordaron; el legado nunca queda expuesto por su cuenta |
| LC7 (nuevo) | Balanceador del proveedor → gateway | El gateway confía en `X-Forwarded-For` **solo** en el número exacto de saltos del proveedor (`trust proxy`) |
| LC8 (nuevo) | Archivo de configuración → gateway | La tabla de rutas se valida al arrancar; si es inválida, el gateway no arranca (falla cerrado) |

## 4. Situación de partida en la fase 1

Hechos del código actual que condicionan el gateway mientras enrute al legado:

| Hecho | Dónde | Consecuencia para el gateway |
| --- | --- | --- |
| `/api/vehicles` y `/api/trips` del legado **no exigen token** en ninguna ruta (incluidas `POST`, `PUT` y `DELETE`) | `legacy/servidor/src/vehicles/routes/vehicle.routes.ts`, `trips/routes/trip.routes.ts` | Publicar el gateway en internet en la fase 1 expone escritura anónima. Ver GW-E3 y R-GW1 |
| `/api/messages` no exige token y toma `senderId` del body (B1) | `trips/routes/trip.messages.ts` | No se enruta (GW-E4) |
| Socket.IO del legado sin autenticación y con `origin: "*"` (B2); no maneja `joinRoom` | `legacy/servidor/src/index.ts` | El proxy WebSocket se implementa en F1-T04 pero la ruta `/socket.io` queda **desactivada** hasta chat-service (F4-T05) |
| El legado firma JWT HS256 con secreto compartido (B3) | `middlewares/auth.middleware.ts` | El gateway **no** verifica tokens en la fase 1: hacerlo exigiría copiar `JWT_SECRET` al gateway, que es justo lo que ADR 0002 prohíbe. La verificación RS256 entra en F2-T07, cuando auth-service publique el JWKS |
| El legado responde errores con el objeto `error` crudo (B5) | `user.routes.ts`, `auth.middleware.ts` | El gateway reemplaza los cuerpos de respuestas 5xx del legado por un Problem Details genérico (GWR-19) |
| Login vive en `/api/users/login` y registro en `/api/users/register` | `usuarios/routes/user.routes.ts` | El rate limit estricto de credenciales se aplica a esas rutas en la fase 1 y a `/api/auth/*` desde F2-T10 |

## 5. Escala de riesgo

La misma de [sistema.md](sistema.md#4-escala-de-riesgo): probabilidad × impacto, Alto (6–9), Medio (3–4), Bajo (1–2). El nivel es el riesgo inherente, antes de mitigar.

## 6. STRIDE por elemento

La columna **Requisito** apunta a la sección 7, que dice qué implementar y cómo probarlo. Las filas con ID que ya existía en `sistema.md` conservan ese ID.

### 6.1 Suplantación (S)

| ID | Amenaza | Riesgo | Mitigación | Requisito | ASVS / API Top 10 | Tarea |
| --- | --- | --- | --- | --- | --- | --- |
| GW-S1 | Token falsificado: `alg: none`, HS256 firmado con la llave pública como secreto, llave inyectada por `jku`/`jwk`/`x5u`, `kid` manipulado | Alto | Verificación con `packages/security`: algoritmo fijo RS256, `iss`, `aud`, `exp`, `nbf`, llave solo del JWKS configurado | GWR-20, GWR-21 | 3.5.3, API2 | F2-T07 |
| GW-S2 | El cliente envía cabeceras internas (`x-user-id`, `x-user-role`, `x-forwarded-*`, `forwarded`, `x-real-ip`) para suplantar a otro usuario o falsear su IP | Alto | El gateway borra toda cabecera de la lista negra antes de reenviar y reescribe `x-forwarded-*` con sus propios valores; los servicios no autorizan con cabeceras | GWR-08, GWR-09 | 14.5.4, 13.2.6 | F1-T04 |
| GW-S3 | Falsificar `X-Forwarded-For` para saltarse el rate limit por IP o ensuciar los logs | Alto | `trust proxy` con el **número** de saltos del proveedor (nunca `true`); la IP del cliente sale de `req.ip` | GWR-10 | 11.1.4, API4 | F1-T04 |
| GW-S4 | Un origen web malicioso se hace pasar por la app y usa un token robado desde un navegador | Bajo | CORS con lista blanca sin credenciales; la autenticación siempre es el `Authorization`, nunca `Origin` ni cookies | GWR-12 | 14.5.2, 14.5.3 | F1-T04 |
| GW-S5 | Id de correlación elegido por el atacante para mezclar sus peticiones con las de otro usuario en los logs o inyectar texto | Medio | Se acepta `x-correlation-id` entrante solo si es un UUID válido; si no, se genera uno nuevo | GWR-11 | 7.1.4, 7.3.1 | F1-T02, F1-T04 |
| GW-S6 | Conexión WebSocket sin token o con token en la query (queda en logs) | Medio | La ruta WS queda desactivada en la fase 1; desde F4-T05 el token va en `auth` del handshake y el gateway rechaza tokens en la query | GWR-24 | 3.1.1, 13.1.3 | F4-T05 |

### 6.2 Manipulación (T)

| ID | Amenaza | Riesgo | Mitigación | Requisito | ASVS / API Top 10 | Tarea |
| --- | --- | --- | --- | --- | --- | --- |
| GW-T1 | Contaminación de parámetros o body que el gateway y el servicio interpretan distinto | Medio | El gateway **no** parsea ni reescribe el body de las rutas reenviadas; el servicio es el único que lo interpreta | GWR-05 | 13.1.1, 5.1.1 | F1-T04 |
| GW-T2 | *Request smuggling*: `Content-Length` y `Transfer-Encoding` contradictorios, o cabeceras duplicadas que el gateway y el destino separan distinto | Medio | Parser estricto de Node (prohibido `--insecure-http-parser`); rechazar peticiones con ambas cabeceras; Node 22 con parches al día | GWR-06 | 13.2.6, 14.2.1 | F1-T04 |
| GW-T3 | Evasión de la tabla de rutas por normalización: `/api/users/..%2f..%2finternal`, `//`, `%2e%2e`, mayúsculas, `/api/usersX` que coincide con el prefijo `/api/users` | Alto | Rechazar con 400 rutas con `..`, `%2e`, `%2f`, `%5c`, `\` o `//`; comparar prefijos por segmento completo y con distinción de mayúsculas; sin `pathRewrite` basado en entrada | GWR-03, GWR-15 | 4.3.2, 12.6.1, API9 | F1-T05 |
| GW-T4 | Manipulación de la tabla de rutas (un PR o una variable de entorno apuntan una ruta a otro destino) | Medio | La tabla vive en un archivo versionado y revisado por PR; se valida con Zod al arrancar; los destinos solo pueden ser hosts de la lista de servicios; falla cerrado | GWR-14 | 14.1.1, 14.1.3 | F1-T05 |
| GW-T5 | Respuesta del destino con cabeceras peligrosas o reveladoras (`set-cookie`, `x-powered-by`, `server`, CORS propio del legado con `*`) | Medio | El gateway quita esas cabeceras de la respuesta y aplica las suyas (Helmet, CORS) | GWR-18 | 14.3.3, 14.5.3, API10 | F1-T04 |

### 6.3 Repudio (R)

| ID | Amenaza | Riesgo | Mitigación | Requisito | ASVS / API Top 10 | Tarea |
| --- | --- | --- | --- | --- | --- | --- |
| GW-R1 | No se puede rastrear una petición entre gateway, servicio y eventos | Medio | Id de correlación generado o aceptado en el gateway, propagado al destino y devuelto en la respuesta | GWR-11 | 7.1.4 | F1-T02, F1-T04 |
| GW-R2 | No queda registro de rechazos del gateway (429, 401, 403, 413, 415) para detectar abuso | Medio | Log de acceso JSON por petición, incluidos los rechazos, con motivo del rechazo | GWR-17 | 7.1.3, 7.2.2 | F1-T04 |

### 6.4 Divulgación de información (I)

| ID | Amenaza | Riesgo | Mitigación | Requisito | ASVS / API Top 10 | Tarea |
| --- | --- | --- | --- | --- | --- | --- |
| GW-I1 | Errores con stack, versiones o rutas internas (propios o del legado) | Medio | Problem Details sin stack; Helmet; `x-powered-by` desactivado; cuerpo 5xx del destino reemplazado | GWR-16, GWR-19 | 7.4.1, 14.3.3 | F1-T02, F1-T04 |
| GW-I2 | El proxy expone rutas internas: `/health` detallado, `/metrics`, `/internal/*`, admin de RabbitMQ, JWKS de prueba | Medio | Tabla de rutas cerrada con 404 por defecto; `/health` solo responde `{"status":"ok"}`; servicios sin puerto público | GWR-02, GWR-13 | 4.3.2, 1.14.1, API9 | F1-T05, F6-T03 |
| GW-I3 | Tokens o datos personales en logs del gateway (cabecera `authorization`, query, cuerpos) | Alto | Logger de `packages/observability` con redacción; el gateway nunca registra cuerpos ni la query completa | GWR-17 | 7.1.1, 7.1.2 | F1-T04 |
| GW-I4 | Respuestas autenticadas guardadas por cachés intermedios o del dispositivo | Medio | `Cache-Control: no-store` en toda respuesta de `/api/*` | GWR-07 | 8.1.1 | F1-T04 |
| GW-I5 | Los mensajes de error del gateway revelan qué servicios existen o están caídos (`ECONNREFUSED core-service:3002`) | Medio | 502/503/504 genéricos con Problem Details; el detalle solo en el log interno | GWR-16 | 7.4.1 | F1-T04 |

### 6.5 Denegación de servicio (D)

| ID | Amenaza | Riesgo | Mitigación | Requisito | ASVS / API Top 10 | Tarea |
| --- | --- | --- | --- | --- | --- | --- |
| GW-D1 | Inundación de peticiones, bodies grandes, conexiones WS abiertas sin fin | Alto | Rate limit global y por ruta; body ≤ 100 kB contado sobre el flujo; límite de conexiones WS por IP; timeouts | GWR-04, GWR-10, GWR-24 | 11.1.4, API4 | F1-T04, F4-T05 |
| GW-D2 | Un destino caído o lento hace que el gateway acumule peticiones colgadas | Medio | Timeout de proxy; desde F5-T02 circuit breaker con 503 rápido | GWR-22, GWR-23 | API4 | F1-T04, F5-T02 |
| GW-D3 | *Slowloris*: cabeceras o body enviados byte a byte para agotar sockets | Medio | `headersTimeout`, `requestTimeout` y `keepAliveTimeout` explícitos en el servidor HTTP | GWR-22 | 11.1.4, API4 | F1-T04 |
| GW-D4 | Fuerza bruta y relleno de credenciales en login y registro | Alto | Rate limit estricto por IP en las rutas de credenciales en el gateway; el límite por correo lo pone auth-service (el gateway no lee el body) | GWR-10 | 2.2.1, API2, API6 | F1-T04, F2-T06 |
| GW-D5 | Bomba de compresión: body con `Content-Encoding: gzip` que se expande en el destino | Bajo | Rechazar con 415 peticiones con `Content-Encoding`; nadie lo necesita | GWR-04 | 13.1.5, API4 | F1-T04 |
| GW-D6 | Cabeceras enormes o miles de cabeceras | Bajo | Límite de Node por defecto (16 KB) sin aumentarlo; `maxHeadersCount` | GWR-06 | API4 | F1-T04 |

### 6.6 Elevación de privilegios (E)

| ID | Amenaza | Riesgo | Mitigación | Requisito | ASVS / API Top 10 | Tarea |
| --- | --- | --- | --- | --- | --- | --- |
| GW-E1 | SSRF: el proxy reenvía a un destino elegido por el usuario (cabecera `Host`, URL absoluta en la línea de petición, opción `router` de `http-proxy-middleware` alimentada con datos de la petición, redirecciones seguidas) | Alto | Destino fijo por ruta tomado solo de la configuración validada; `changeOrigin: true`; sin opción `router` dinámica; sin seguir redirecciones; peticiones en forma absoluta rechazadas | GWR-14, GWR-15 | 5.2.6, 12.6.1, 5.1.5, API7 | F1-T05 |
| GW-E2 | CORS permisivo permite que una web maliciosa use la API desde un navegador | Bajo | Lista blanca por variable de entorno; nunca `*`; origen `null` rechazado | GWR-12 | 14.5.3 | F1-T04 |
| GW-E3 | En la fase 1 el gateway hace públicas rutas del legado que no exigen token (escritura anónima de viajes y vehículos) | Alto | El gateway de la fase 1 solo corre en local o en la LAN de desarrollo; no se despliega en internet hasta que esas rutas estén en core-service. Desde F2-T07, las rutas marcadas `auth: required` en la tabla rechazan peticiones sin token válido | GWR-01, GWR-21 | 4.1.1, 1.4.1, API5 | F1-T04, F2-T07 |
| GW-E4 | Enrutar `/api/messages` del legado, que no tiene autenticación y acepta `senderId` del body (B1) | Alto | `/api/messages` no está en la tabla de rutas (404) | GWR-02 | 4.1.1, 4.2.1, API1 | F1-T05 |
| GW-E5 | Métodos no previstos (`TRACE`, `CONNECT`, métodos inventados) llegan al destino y activan comportamientos no probados | Bajo | Lista de métodos por ruta en la tabla; 405 en otro caso | GWR-03 | 13.2.1, 14.5.1 | F1-T05 |
| GW-E6 | Dependencia del proxy comprometida o abandonada: `http-proxy-middleware` depende de `http-proxy`, sin versiones nuevas desde 2020 | Medio | Versiones fijadas; `npm audit` y Dependabot; pruebas de las amenazas GW-T2, GW-T3 y GW-E1 sobre el proxy real; revisar alternativa si aparece una vulnerabilidad sin parche | GWR-25 | 14.2.1, 14.2.4 | F1-T04 |

## 7. Requisitos de implementación del gateway

Cada requisito es verificable y tiene una prueba asociada. F1-T04 y F1-T05 deben citar estos IDs en su PR. Las cifras son valores iniciales configurables por variable de entorno; el valor de la tabla es el predeterminado.

### 7.1 Entrada y enrutamiento

| ID | Requisito | Prueba que lo demuestra | Amenazas | Tarea |
| --- | --- | --- | --- | --- |
| GWR-01 | En la fase 1 el gateway escucha solo en la red de desarrollo. No hay despliegue público hasta F6, y en F6 el legado ya no existe | Revisión del PR de despliegue; `infra/` no publica el puerto del legado | GW-E3 | F1-T04 |
| GWR-02 | La tabla de rutas es una lista cerrada. Fase 1: `/api/users`, `/api/vehicles`, `/api/trips` → legado. **No** incluye `/api/messages` ni `/socket.io` (desactivado). Toda ruta fuera de la tabla responde 404 Problem Details, sin tocar ningún destino | Prueba por cada prefijo permitido; prueba de 404 para `/api/messages`, `/socket.io`, `/.env`, `/.git/config`, `/metrics`, `/internal/x` | GW-I2, GW-E4 | F1-T05 |
| GWR-03 | Cada ruta declara sus métodos (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`); `OPTIONS` lo maneja CORS; el resto responde 405. Las rutas con `..`, `%2e`, `%2f`, `%5c`, `\` o `//` responden 400. Los prefijos se comparan por segmento completo (`/api/users` no casa con `/api/usersx`) | Pruebas de 405 con `TRACE` y `FOO`; pruebas de 400 con cada patrón; prueba de 404 con `/api/usersx` y `/API/users` | GW-T3, GW-E5 | F1-T05 |
| GWR-04 | Body ≤ 100 kB: 413 si `Content-Length` lo supera y corte del flujo si se supera al transmitir sin `Content-Length`. En `POST`, `PUT` y `PATCH`, `Content-Type` debe ser `application/json` (con o sin `charset=utf-8`); si no, 415. Peticiones con `Content-Encoding` responden 415 | Pruebas de 413 (con y sin `Content-Length`), 415 por tipo y por `Content-Encoding` | GW-D1, GW-D5, GW-T1 | F1-T04 |
| GWR-05 | El gateway no usa `express.json()` ni otro parser en las rutas reenviadas: el body pasa como flujo sin modificar | Prueba que envía un JSON con claves duplicadas y comprueba que el destino recibe los bytes idénticos | GW-T1 | F1-T04 |
| GWR-06 | Servidor HTTP de Node sin `--insecure-http-parser`, sin aumentar `maxHeaderSize`; `maxHeadersCount` = 100. Las peticiones con `Content-Length` y `Transfer-Encoding` a la vez responden 400 | Prueba con socket crudo enviando ambas cabeceras; prueba con 101 cabeceras | GW-T2, GW-D6 | F1-T04 |
| GWR-07 | Toda respuesta de `/api/*` lleva `Cache-Control: no-store` | Prueba de cabecera en una ruta reenviada y en un 404 | GW-I4 | F1-T04 |

### 7.2 Cabeceras e identidad

| ID | Requisito | Prueba que lo demuestra | Amenazas | Tarea |
| --- | --- | --- | --- | --- |
| GWR-08 | Antes de reenviar, el gateway borra de la petición: `x-user-id`, `x-user-role`, cualquier `x-user-*`, `x-internal-*`, `forwarded`, `x-real-ip`, `x-forwarded-host`, `x-forwarded-proto`, `x-forwarded-for` (los vuelve a poner él), `x-original-url`, `x-rewrite-url`, `x-http-method-override`, `cookie` y `proxy-authorization`. La lista vive en una constante con nombre en el gateway | Prueba con un destino falso que registra las cabeceras recibidas: ninguna de la lista llega con el valor del cliente | GW-S2 | F1-T04 |
| GWR-09 | El gateway pone `x-forwarded-for` (IP según GWR-10), `x-forwarded-proto` y `x-correlation-id`. Las únicas cabeceras de petición que pasan son `authorization`, `content-type`, `content-length`, `accept`, `accept-language`, `user-agent` y las propias del proxy y del WebSocket | Igual que GWR-08 | GW-S2 | F1-T04 |
| GWR-10 | `app.set('trust proxy', N)` con `N` = saltos del proveedor (0 en local), nunca `true`. Rate limit por `req.ip`: global 100 peticiones/min; `POST /api/users/login`, `POST /api/users/register` y, desde F2-T10, `POST /api/auth/*`: 5/min. Respuesta 429 Problem Details con `Retry-After` y cabeceras `RateLimit-*` estándar | Prueba que envía `X-Forwarded-For` falso y comprueba que el límite sigue aplicando a la IP real; prueba de 429 en el sexto login | GW-S3, GW-D1, GW-D4 | F1-T04 |
| GWR-11 | `x-correlation-id` entrante se acepta solo si es un UUID; si no, se genera uno (`crypto.randomUUID`). Se propaga al destino y se devuelve en la respuesta | Prueba con id válido (se conserva), inválido o con saltos de línea (se reemplaza) | GW-S5, GW-R1 | F1-T02, F1-T04 |
| GWR-12 | CORS: orígenes desde `CORS_ALLOWED_ORIGINS` (lista separada por comas, validada al arrancar; vacía en producción si no hay cliente web). Nunca `*`, nunca reflejar el `Origin`, origen `null` rechazado, `credentials: false`, métodos y cabeceras explícitos, `maxAge` 600. Peticiones sin `Origin` (la app nativa) pasan sin cabeceras CORS | Prueba de preflight con origen permitido, no permitido y `null` | GW-S4, GW-E2 | F1-T04 |

### 7.3 Configuración, destinos y respuestas

| ID | Requisito | Prueba que lo demuestra | Amenazas | Tarea |
| --- | --- | --- | --- | --- |
| GWR-13 | `GET /health` responde `200 {"status":"ok"}` sin versiones, dependencias ni estado de destinos, y sin rate limit estricto. Cualquier comprobación detallada es interna y no pasa por el gateway | Prueba de que la respuesta tiene exactamente esa forma | GW-I2 | F1-T04 |
| GWR-14 | La tabla de rutas (prefijo, servicio, métodos, `auth: public \| required`, `websocket: bool`) es un archivo versionado. Los destinos se definen por **nombre de servicio**, y su URL sale de una lista de servicios (`LEGACY_URL`, más adelante `AUTH_URL`, etc.). Al arrancar se valida con Zod `.strict()`: protocolo `http` o `https`, sin credenciales en la URL, sin query ni fragmento, prefijos únicos que empiezan por `/api/` o son `/socket.io`. Si algo falla, el proceso termina con error y no escucha | Prueba de F1-T05 que cambia un destino solo por config; pruebas de arranque fallido con URL con `user:pass@`, prefijo duplicado y servicio desconocido | GW-T4, GW-E1 | F1-T05 |
| GWR-15 | `http-proxy-middleware` con `target` fijo por ruta, `changeOrigin: true`, `xfwd: false` (las cabeceras las pone GWR-09), `followRedirects: false`, sin opción `router` ni `pathRewrite` que dependan de la petición. El gateway rechaza con 400 peticiones en forma absoluta (`GET http://otro-host/ HTTP/1.1`) e ignora la cabecera `Host` para enrutar | Prueba con `Host: 169.254.169.254` y con petición absoluta: el destino falso recibe la petición solo en el caso permitido y nunca se contacta otra dirección | GW-E1, GW-T3 | F1-T05 |
| GWR-16 | Errores propios del gateway (404, 405, 413, 415, 429, 502, 503, 504) en Problem Details (RFC 9457) de `packages/observability`, con `instance` = id de correlación y sin stack, nombres de host ni códigos de error de Node | Prueba de 502 con destino apagado: el cuerpo no contiene `ECONNREFUSED` ni el host | GW-I1, GW-I5 | F1-T02, F1-T04 |
| GWR-17 | Log de acceso JSON por petición con: hora UTC, id de correlación, método, prefijo de la tabla (no la URL completa), estado, latencia, IP, motivo de rechazo si lo hubo y, desde F2-T07, `sub`. Redacción de `authorization`, `cookie`, `password`, `contraseña`, `token`, `cedula`. Nunca cuerpos ni query | Prueba que captura el log de una petición con `Authorization` y query `?token=x` y comprueba que no aparecen | GW-I3, GW-R2 | F1-T04 |
| GWR-18 | En las respuestas reenviadas el gateway quita `x-powered-by`, `server`, `set-cookie` y toda cabecera `access-control-*` del destino, y aplica Helmet: CSP `default-src 'none'; frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS (solo detrás de TLS), `Cross-Origin-Resource-Policy: same-origin`. `app.disable('x-powered-by')` | Prueba con un destino falso que envía esas cabeceras: no llegan al cliente; prueba de cabeceras Helmet | GW-T5, GW-I1 | F1-T04 |
| GWR-19 | Si el destino responde 5xx, el gateway reemplaza el cuerpo por un Problem Details genérico con el mismo estado y registra el original solo en el log interno (sin datos personales). Las respuestas 2xx y 4xx pasan sin modificar | Prueba con destino falso que responde 500 con un stack: el cliente no lo ve | GW-I1 | F1-T04 |

### 7.4 Autenticación (desde la fase 2)

| ID | Requisito | Prueba que lo demuestra | Amenazas | Tarea |
| --- | --- | --- | --- | --- |
| GWR-20 | El gateway verifica tokens con `packages/security` según ADR 0002: solo `RS256`, `iss` y `aud` configurados, `exp`/`nbf` con 30 s de tolerancia, llave solo del JWKS configurado; ignora `jku`, `x5u` y `jwk` | Pruebas con `alg: none`, HS256 firmado con la llave pública, `jku` externo, `kid` desconocido, `aud` ajeno y token vencido: todas 401 | GW-S1 | F2-T07 |
| GWR-21 | Rutas `auth: required` sin token válido responden 401 en el gateway sin contactar al destino. El gateway **no** pasa la identidad en cabeceras: el servicio vuelve a verificar el mismo `Authorization` | Prueba de 401 sin token; prueba de que el destino no recibe `x-user-*` | GW-S1, GW-E3 | F2-T07 |

### 7.5 Disponibilidad y WebSocket

| ID | Requisito | Prueba que lo demuestra | Amenazas | Tarea |
| --- | --- | --- | --- | --- |
| GWR-22 | Servidor HTTP: `headersTimeout` 10 s, `requestTimeout` 30 s, `keepAliveTimeout` 5 s. Proxy: `proxyTimeout` 10 s y `timeout` 10 s; al vencer, 504 Problem Details | Prueba con destino que nunca responde: 504 en ≤ 11 s; prueba de socket que envía cabeceras lentas: cerrado a los 10 s | GW-D2, GW-D3 | F1-T04 |
| GWR-23 | Circuit breaker por destino: tras 5 fallos seguidos o 50 % de errores en 30 s, 503 inmediato durante 15 s | Prueba con destino que falla | GW-D2 | F5-T02 |
| GWR-24 | El proxy WebSocket solo acepta `upgrade` en las rutas con `websocket: true` (ninguna en la fase 1); máximo 5 conexiones simultáneas por IP; el upgrade pasa por CORS y rate limit; se rechaza el token en la query. El tamaño de mensajes y la autenticación del handshake los aplica chat-service | Prueba de upgrade en una ruta sin `websocket` (rechazado); prueba de la sexta conexión (rechazada) | GW-S6, GW-D1 | F1-T04, F4-T05 |

### 7.6 Cadena de suministro

| ID | Requisito | Prueba que lo demuestra | Amenazas | Tarea |
| --- | --- | --- | --- | --- |
| GWR-25 | Dependencias del gateway fijadas en `package-lock.json` y justificadas en el PR (`express`, `helmet`, `cors`, `express-rate-limit`, `http-proxy-middleware`). Las pruebas de GWR-03, GWR-06 y GWR-15 corren contra el proxy real, no contra un doble | CI: `npm audit --audit-level=high`, Dependabot; ZAP baseline contra el gateway | GW-E6 | F1-T04 |

## 8. STRIDE por flujo

### 8.1 Petición HTTP autenticada a un servicio

1. El cliente envía `PUT /api/trips/:id` con `Authorization: Bearer …` al balanceador.
2. El gateway normaliza y valida método, ruta, tamaño y tipo (GWR-03, GWR-04).
3. Borra cabeceras internas, fija `x-forwarded-*` e id de correlación (GWR-08 a GWR-11).
4. Aplica CORS y rate limit (GWR-10, GWR-12); desde F2-T07, verifica el token (GWR-20, GWR-21).
5. Reenvía el flujo sin tocar al destino de la tabla (GWR-05, GWR-15) y limpia la respuesta (GWR-18, GWR-19).

| STRIDE | Amenaza clave | Referencia |
| --- | --- | --- |
| S | Token falso; cabecera de identidad inyectada; IP falsa | GW-S1, GW-S2, GW-S3 |
| T | Evasión de ruta; *smuggling*; body interpretado distinto | GW-T1, GW-T2, GW-T3 |
| R | Sin traza entre gateway y servicio | GW-R1, GW-R2 |
| I | Token en logs; error interno al cliente | GW-I1, GW-I3 |
| D | Inundación, *slowloris*, destino lento | GW-D1, GW-D2, GW-D3 |
| E | SSRF; ruta interna expuesta | GW-E1, GW-I2 |

### 8.2 Inicio de sesión

1. `POST /api/users/login` (fase 1) o `/api/auth/login` (desde F2-T10) llega al gateway.
2. El gateway aplica el límite de 5/min por IP (GWR-10) y reenvía sin leer el body.
3. El servicio aplica el límite por correo y responde con mensaje genérico.

| STRIDE | Amenaza clave | Referencia |
| --- | --- | --- |
| S | Relleno de credenciales desde muchas IP (el límite por IP no basta) | GW-D4 + AUTH-S1 (límite por correo en auth-service) |
| I | Contraseña en el log de acceso | GW-I3 (el gateway nunca registra cuerpos) |
| D | Saturar argon2 con muchas peticiones | GW-D4, AUTH-D1 |

### 8.3 Conexión WebSocket (desde F4-T05)

1. El cliente abre `wss://…/socket.io/` con el token en `auth` del handshake.
2. El gateway solo acepta el `upgrade` en la ruta marcada `websocket: true`, aplica CORS, rate limit y el máximo de conexiones por IP (GWR-24).
3. chat-service verifica el token y la pertenencia a la sala (CHAT-S2, CHAT-I1).

| STRIDE | Amenaza clave | Referencia |
| --- | --- | --- |
| S | Token en la query; conexión sin token | GW-S6, CHAT-S2 |
| D | Miles de sockets abiertos | GW-D1 (GWR-24), CHAT-D1 |
| E | `upgrade` en una ruta HTTP para llegar a otro servicio | GW-E1 (GWR-24) |

## 9. Casos de abuso para las pruebas de F1-T04 y F1-T05

Lista mínima de pruebas negativas. Cada una debe existir como prueba automatizada con Supertest (o socket crudo cuando Supertest normaliza la petición).

| # | Petición de ataque | Resultado esperado | Requisito |
| --- | --- | --- | --- |
| A1 | `GET /api/messages/123` | 404, el legado no recibe nada | GWR-02 |
| A2 | `GET /api/users/..%2f..%2fhealth` y `GET /api//users` | 400 | GWR-03 |
| A3 | `GET http://169.254.169.254/latest/meta-data/ HTTP/1.1` (forma absoluta) | 400; ninguna conexión saliente a esa dirección | GWR-15 |
| A4 | `GET /api/trips` con `Host: evil.example` | Llega al legado con el `Host` del destino configurado | GWR-15 |
| A5 | `GET /api/users/me` con `x-user-id: <id de otro>` | El destino no recibe `x-user-id` | GWR-08 |
| A6 | 6 × `POST /api/users/login` con `X-Forwarded-For` distinto cada vez | La sexta responde 429 | GWR-10 |
| A7 | `POST /api/trips` con 200 kB, con y sin `Content-Length` | 413 | GWR-04 |
| A8 | `POST /api/trips` con `Content-Type: text/plain` o `Content-Encoding: gzip` | 415 | GWR-04 |
| A9 | `TRACE /api/trips` | 405 | GWR-03 |
| A10 | Petición con `Content-Length` y `Transfer-Encoding: chunked` | 400 | GWR-06 |
| A11 | Preflight desde `https://evil.example` y desde `Origin: null` | Sin `Access-Control-Allow-Origin` | GWR-12 |
| A12 | Destino apagado | 502 Problem Details sin `ECONNREFUSED` ni host | GWR-16 |
| A13 | Destino que responde 500 con stack | 500 Problem Details genérico | GWR-19 |
| A14 | `x-correlation-id: abc\n{"nivel":"admin"}` | Se reemplaza por un UUID nuevo | GWR-11 |
| A15 | `Upgrade: websocket` en `/api/trips` y en `/socket.io` (fase 1) | Rechazado | GWR-24 |
| A16 | `GET /.env`, `GET /.git/config`, `GET /metrics` | 404 | GWR-02 |

## 10. Riesgos residuales del gateway

| ID | Riesgo | Por qué queda | Nivel residual | Revisar cuando |
| --- | --- | --- | --- | --- |
| R-GW1 | En la fase 1, cualquiera en la red de desarrollo puede escribir viajes y vehículos sin token a través del gateway | El legado no protege esas rutas y el gateway no puede verificar HS256 sin copiar el secreto (ADR 0002) | Bajo (solo red local, GWR-01) | Al migrar vehículos y viajes a core-service (F3); si alguien propone desplegar antes de F3 |
| R-GW2 | El rate limit vive en memoria: con más de una instancia del gateway, cada una cuenta por su lado y el límite real se multiplica | No hay Redis ni almacén compartido en el alcance | Bajo | Si se escala a más de una instancia; requiere ADR para agregar Redis |
| R-GW3 | El límite por IP no detiene relleno de credenciales distribuido ni usuarios detrás del mismo NAT de la universidad (que pueden bloquearse entre sí) | Sin lectura del body en el gateway; IP compartida en el campus | Medio | Con el límite por correo de F2-T06; ajustar cifras con datos reales |
| R-GW4 | `http-proxy` (dependencia de `http-proxy-middleware`) no recibe versiones nuevas | Es el proxy de referencia del plan; las alternativas cambian la tarea | Medio | Ante cualquier aviso de seguridad sin parche; evaluar `undici` o un proxy propio con ADR |
| R-GW5 | Tráfico gateway → servicios sin TLS en la red privada | Igual que R5 de [sistema.md](sistema.md#7-riesgos-residuales) | Bajo | Igual que R5 |

## 11. Mantenimiento

- Cada ruta nueva en la tabla actualiza GWR-02 y, si es pública (`auth: public`), se justifica en el PR.
- Cada cambio de proveedor de despliegue revisa GWR-01, GWR-10 (`trust proxy`) y GWR-18 (HSTS).
- Los IDs `GW-*` y `GWR-*` son estables; una amenaza que deja de aplicar se marca como retirada, no se borra ni se renumera.

## 12. Estado de implementación

### F1-T04 (gateway base)

Implementados con prueba automatizada en `gateway/test/`: GWR-01 (compose sin puerto del legado), GWR-04, GWR-05, GWR-06, GWR-07, GWR-08, GWR-09, GWR-10, GWR-11, GWR-12, GWR-13, GWR-16, GWR-17, GWR-18, GWR-19, GWR-22 (salvo circuit breaker, F5-T02) y la parte de GWR-24 que toca a F1-T04 (WebSocket construido y apagado; límite de 5 conexiones por IP probado con una ruta de prueba). Casos de abuso cubiertos: A1, A4 a A16 (A2 y A3 son de F1-T05).

Decisiones y diferencias con el texto de la sección 7, para revisar:

| Requisito | Qué se hizo | Por qué |
| --- | --- | --- |
| GWR-03 (`FOO`) | Un método inventado lo rechaza el parser de Node con 400 antes de llegar a Express; `TRACE` sí responde 405 | Node no entrega métodos desconocidos a la aplicación; el efecto (no llega al destino) es el mismo |
| GWR-03 (`OPTIONS`) | `OPTIONS` solo lo responde CORS; si no es un preflight permitido responde 405 y nunca llega al destino | El legado no necesita `OPTIONS` |
| GWR-04 | El 415 por `Content-Type` aplica a `POST`, `PUT` y `PATCH` **con body**. Un `POST` vacío (p. ej. sumar un pasajero) pasa sin `Content-Type` | Sin body no hay nada que interpretar mal y la app tiene rutas `POST` sin body |
| GWR-06 | Node trunca en `maxHeadersCount` en vez de rechazar, así que se fija en 101 y el gateway responde 431 a partir de la cabecera 101 | Responder en vez de ignorar cabeceras en silencio |
| GWR-11 | El filtro de UUID va antes de `correlationIdMiddleware` de observability, que dentro de la red acepta un formato más amplio | Solo el borde público exige UUID |
| GWR-16 | `instance` lleva la ruta pedida y el id de correlación va en la extensión `correlationId` | Es el formato común de `@asist/observability` (F1-T02); cambiarlo afecta a todos los servicios |
| GWR-19 | El log interno guarda el estado 5xx del destino, no su cuerpo | El cuerpo del legado puede traer datos personales |
| GWR-24 | El upgrade comprueba ruta, token en la query, origen y conexiones por IP. El rate limit por petición no aplica al upgrade todavía | Se completa en F4-T05, cuando exista una ruta WebSocket |
| R-GW4 | `http-proxy-middleware` 4.x ya no depende de `http-proxy` sino de `httpxy` (mantenido por UnJS) | El riesgo residual baja; se mantiene la vigilancia con `npm audit` |

### F1-T05 (tabla de rutas)

Implementados con prueba automatizada: GWR-02, GWR-03, GWR-14 y GWR-15; casos de abuso A2 y A3. La tabla vive en `gateway/config/routes.json` y una prueba demuestra que el mismo código envía `/api/trips` al legado o a otro servicio cambiando solo la configuración.

| Requisito | Qué se hizo | Por qué |
| --- | --- | --- |
| GWR-14 | Además de lo pedido, se rechazan prefijos que se solapan (`/api/users` con `/api/users/admin`) y `auth: "required"` | Con solapamiento, el orden de la tabla decidiría el destino. `required` sin verificación JWT (F2-T07) dejaría la ruta abierta creyendo que está protegida: falla cerrado |
| GWR-14 | La lista de servicios es explícita en el archivo (`"legacy": "LEGACY_URL"`) y la variable debe llamarse `*_URL` | Un PR no puede apuntar un servicio a una variable cualquiera del entorno |
| GWR-03 | `HEAD` se permite donde se permite `GET`; el 405 lleva `Allow` | RFC 9110 |

