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
| Proxy con destino fijo, sin `router`, sin `pathRewrite`, sin seguir redirecciones; body como flujo, contado y cortado a los 100 kB; 504 a los 10 s | `proxy/route-proxy.ts` | GWR-05, GWR-15, GWR-22 |
| Respuesta sin `x-powered-by`, `server`, `set-cookie` ni `access-control-*` del destino; un 5xx del destino se reemplaza por Problem Details genérico | `proxy/response-headers.ts`, `proxy/route-proxy.ts` | GWR-18, GWR-19 |
| 404, 405, 413, 415, 429, 502, 504 en Problem Details sin stack ni hosts | `gateway-errors.ts` + `problemDetailsHandler` | GWR-16 |
| Servidor: `headersTimeout` 10 s, `requestTimeout` 30 s, `keepAliveTimeout` 5 s, parser estricto | `server.ts` | GWR-06, GWR-22 |
| WebSocket: solo en rutas con `websocket: true` (ninguna en la fase 1), sin token en la query, origen en lista blanca, máximo 5 por IP | `websocket.ts` | GWR-24 |

## Rutas de la fase 1

| Prefijo | Destino | WebSocket |
| --- | --- | --- |
| `/api/users` | legacy | no |
| `/api/vehicles` | legacy | no |
| `/api/trips` | legacy | no |

`/api/messages` y `/socket.io` **no** se enrutan: el legado no los protege (GW-E4, B1, B2). Todo lo que no esté en la tabla responde 404 sin tocar ningún destino. El gateway **no verifica JWT** todavía: el legado firma HS256 y ADR 0002 prohíbe copiar su secreto; la verificación RS256 llega en F2-T07.

> Fase 1 = solo red local (GWR-01). El legado no pide token en `/api/vehicles` ni `/api/trips`; no publiques el gateway en internet hasta que esas rutas estén en core-service (R-GW1).

## Variables de entorno

Se validan con Zod al arrancar. Si algo no es válido, el gateway registra el error y **no escucha** (falla cerrado).

| Variable | Por defecto | Qué es |
| --- | --- | --- |
| `LEGACY_URL` | obligatoria | Origen del legado, p. ej. `http://legacy-servidor:8080`. Solo `http`/`https`, sin credenciales, ruta ni query |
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

Las pruebas levantan el gateway real sobre un puerto efímero y un destino falso que registra lo que recibe. Las peticiones que Supertest normalizaría (cabeceras contradictorias, slowloris, upgrade) se envían por socket crudo.
