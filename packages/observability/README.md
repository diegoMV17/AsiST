# @asist/observability

Piezas de observabilidad compartidas por `gateway` y los servicios (F1-T02).

| Export | Para qué |
| --- | --- |
| `createLogger({ service })` | Logger Pino JSON. Agrega `service`, hora ISO y `correlationId`; redacta a cualquier profundidad los campos cuyo nombre contenga `authorization`, `password`, `contraseña`, `token`, `cedula` o `cookie`. |
| `correlationIdMiddleware()` | Toma `x-correlation-id` si es válido (1 a 128 caracteres `A-Za-z0-9._:-`) o genera un UUID. Lo devuelve en la respuesta y lo deja en `getCorrelationId()` durante la petición. |
| `HttpProblem` | Error que se presenta como Problem Details (RFC 9457). |
| `problemDetailsHandler({ logger, mappers })` | Último middleware de Express. Responde `application/problem+json` sin stack ni mensajes internos. Los errores de dominio se traducen con `mappers` propios de cada servicio. |

## Uso en un servicio

```ts
import express from 'express';
import {
  HttpProblem,
  correlationIdMiddleware,
  createLogger,
  problemDetailsHandler,
  type ErrorMapper,
} from '@asist/observability';

const logger = createLogger({ service: 'core-service', level: 'info' });

const domainErrors: ErrorMapper = (error) =>
  error instanceof SeatsExhaustedError ? new HttpProblem({ status: 409, title: 'Sin cupos disponibles' }) : undefined;

const app = express();
app.use(correlationIdMiddleware());
// ... rutas
app.use(problemDetailsHandler({ logger, mappers: [domainErrors] }));
```

El paquete se consume compilado (`dist/`): `npm run build` en la raíz lo genera antes que los servicios.

## Scripts

`npm run lint`, `npm run typecheck`, `npm test` (Vitest con cobertura mínima del 85–90 %) y `npm run build`.
