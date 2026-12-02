# gateway

Única entrada pública de AsiST (F1-T04). Recibe todo lo que manda la app y lo reenvía a un destino de una tabla cerrada de rutas. No tiene lógica de negocio ni base de datos.

Diseño y amenazas: [docs/threat-model/gateway.md](../docs/threat-model/gateway.md). Los IDs `GWR-*` y `A*` de este archivo vienen de ahí.

## Qué hace cada petición

```
correlación (solo UUID) → log de acceso → Helmet + no-store → /health
→ CORS → rate limit → validación (método, tamaño, tipo, cabeceras)
→ tabla de rutas → limpieza de cabeceras → proxy → respuesta filtrada
→ errores RFC 9457
```

| Paso | Archivo | Requisitos |
| --- | --- | --- |
| Id de correlación: se acepta solo un UUID; si no, se genera | `src/interfaces/http/middleware/correlation.ts` + `@asist/observability` | GWR-11 |
| Log JSON por petición: método, prefijo, estado, latencia, IP y motivo del rechazo. Nunca cuerpo, query ni cabeceras | `middleware/access-log.ts` | GWR-17 |
| Helmet (CSP `default-src 'none'`, `nosniff`, `no-referrer`, CORP, HSTS solo con `HSTS_ENABLED=true`) y `Cache-Control: no-store` | `middleware/security-headers.ts` | GWR-07, GWR-18 |
| `GET /health` → `{"status":"ok"}`, sin rate limit | `app.ts` | GWR-13 |
| CORS con lista blanca exacta, sin credenciales; sin `Origin` no hay cabeceras CORS | `middleware/cors.ts` | GWR-12 |
| Rate limit por `req.ip`: 100/min global, 5/min en login y registro | `middleware/rate-limit.ts` | GWR-10 |
| 405 método, 400 `Content-Length` + `Transfer-Encoding`, 415 `Content-Encoding` o tipo no JSON, 413 más de 100 kB, 431 más de 100 cabeceras | `middleware/request-guards.ts` | GWR-03, GWR-04, GWR-06 |
| Solo pasan `authorization`, `content-type`, `content-length`, `transfer-encoding`, `accept`, `accept-language` y `user-agent`; el gateway pone `x-forwarded-for`, `x-forwarded-proto` y `x-correlation-id` | `middleware/forwarded-headers.ts` | GWR-08, GWR-09 |
| Forma absoluta y rutas con `..`, `%2e`, `%2f`, `%5c`, `\\` o `//` → 400 | `middleware/path-safety.ts` | GWR-03, GWR-15 |
| Método no declarado por la ruta → 405 con `Allow` | `app.ts` | GWR-03 |
| Proxy con destino fijo, sin `router`, sin `pathRewrite`, sin seguir redirecciones; body como flujo, contado y cortado a los 100 kB; 504 a los 10 s | `proxy/route-proxy.ts` | GWR-05, GWR-15, GWR-22 |
| Respuesta sin `x-powered-by`, `server`, `set-cookie` ni `access-control-*` del destino; un 5xx del destino se reemplaza por Problem Details genérico | `proxy/response-headers.ts`, `proxy/route-proxy.ts` | GWR-18, GWR-19 |
| 404, 405, 413, 415, 429, 502, 504 en Problem Details sin stack ni hosts | `gateway-errors.ts` + `problemDetailsHandler` | GWR-16 |
| Servidor: `headersTimeout` 10 s, `requestTimeout` 30 s, `keepAliveTimeout` 5 s, parser estricto | `server.ts` | GWR-06, GWR-22 |
| WebSocket: solo en rutas con `websocket: true` (ninguna en la fase 1), sin token en la query, origen en lista blanca, máximo 5 por IP | `websocket.ts` | GWR-24 |

## Tabla de rutas (F1-T05)

Las rutas viven en [`config/routes.json`](config/routes.json), no en el código (GWR-14). Cada ruta apunta a un **nombre de servicio**; la URL del servicio sale de la variable de entorno que `services` le asigna:

```json
{
  "services": { "legacy": "LEGACY_URL" },
  "routes": [
    { "prefix": "/api/trips", "service": "legacy", "methods": ["GET", "POST", "PUT", "DELETE"], "auth": "public", "websocket": false }
  ]
}
```

Para mover `/api/trips` a core-service (fase 3) basta con agregar `"core": "CORE_URL"` a `services`, cambiar `"service": "core"` en la ruta y definir `CORE_URL` en el compose. No se toca código.

Al arrancar se valida con Zod en modo estricto; si algo falla, el gateway no escucha:

- Prefijos `/api/<segmentos en minúscula>` o `/socket.io`, sin barra final, únicos y sin solaparse (`/api/users` y `/api/users/admin` no pueden convivir).
- Métodos de `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, sin repetir. `HEAD` va con `GET`; cualquier otro método responde 405 con `Allow`.
- `auth` solo puede ser `public` hasta F2-T07: una ruta `required` sin verificación de JWT quedaría abierta, así que se rechaza.
- Servicio declarado en `services`; variable de entorno con nombre `*_URL`; URL `http`/`https` sin credenciales, ruta, query ni fragmento.
- Campos desconocidos (por ejemplo un `router` o un `pathRewrite`) se rechazan.

Antes de enrutar, el gateway responde 400 a peticiones en forma absoluta (`GET http://otro-host/ HTTP/1.1`) y a rutas con `..`, `%2e`, `%2f`, `%5c`, `\` o `//` (GWR-03, GWR-15). Los prefijos se comparan por segmento completo y con mayúsculas: `/api/usersx` y `/API/users` dan 404.

Rutas de la fase 1:

| Prefijo | Servicio | Métodos | WebSocket |
| --- | --- | --- | --- |
| `/api/users` | legacy | GET, POST, PUT, DELETE | no |
| `/api/vehicles` | legacy | GET, POST, PUT, DELETE | no |
| `/api/trips` | legacy | GET, POST, PUT, DELETE | no |

`/api/messages` y `/socket.io` **no** se enrutan: el legado no los protege (GW-E4, B1, B2). Todo lo que no esté en la tabla responde 404 sin tocar ningún destino. El gateway **no verifica JWT** todavía: el legado firma HS256 y ADR 0002 prohíbe copiar su secreto; la verificación RS256 llega en F2-T07.

> Fase 1 = solo red local (GWR-01). El legado no pide token en `/api/vehicles` ni `/api/trips`; no publiques el gateway en internet hasta que esas rutas estén en core-service (R-GW1).

## Variables de entorno

Se validan con Zod al arrancar. Si algo no es válido, el gateway registra el error y **no escucha** (falla cerrado).

| Variable | Por defecto | Qué es |
| --- | --- | --- |
| `LEGACY_URL` (y cada `*_URL` de `services`) | obligatoria | Origen del servicio, p. ej. `http://legacy-servidor:8080`. Solo `http`/`https`, sin credenciales, ruta ni query |
| `ROUTES_FILE` | `config/routes.json` | Otra tabla de rutas (p. ej. montada de solo lectura) |
| `PORT` | `8080` | Puerto de escucha |
| `CORS_ALLOWED_ORIGINS` | vacío | Orígenes web permitidos, separados por coma. Nunca `*` ni `null` |
| `TRUST_PROXY_HOPS` | `0` | Saltos de proxy de confianza delante del gateway (balanceador del proveedor). Nunca `true` |
| `RATE_LIMIT_GLOBAL_PER_MINUTE` | `100` | Peticiones por minuto y por IP |
| `RATE_LIMIT_CREDENTIALS_PER_MINUTE` | `5` | Peticiones por minuto y por IP a login y registro |
| `HSTS_ENABLED` | `false` | `true` solo detrás de TLS |
| `LOG_LEVEL` | `info` | Nivel de Pino |

## Correr

Con todo el entorno (recomendado): `docker compose -f infra/docker-compose.yml up --build` desde la raíz (ver [infra/README.md](../infra/README.md)). El gateway queda en `http://localhost:8080`.

Suelto, con el legado ya corriendo en el puerto 3000:

```bash
npm run build -w @asist/observability -w @asist/gateway
LEGACY_URL=http://localhost:3000 PORT=8080 npm start -w @asist/gateway
```

## Scripts

`npm run lint`, `npm run typecheck`, `npm test` (Vitest con cobertura mínima del 85–90 %) y `npm run build`. Lint, tipos y pruebas leen `@asist/observability` desde su código fuente (`paths` en `tsconfig.json` y `alias` en `vitest.config.ts`), así que no hace falta compilarlo antes; el build y la imagen usan su `dist/`.

Las pruebas levantan el gateway real sobre un puerto efímero y un destino falso que registra lo que recibe. Las peticiones que Supertest normalizaría (forma absoluta, rutas codificadas, cabeceras contradictorias, slowloris, upgrade) se envían por socket crudo.
