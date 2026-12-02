import type { Logger } from '@asist/observability';
import { CORRELATION_ID_HEADER } from '@asist/observability';
import type { NextFunction, Request, Response } from 'express';

const UNMATCHED_ROUTE = 'sin-ruta';
const NANOSECONDS_PER_MILLISECOND = 1_000_000n;
const rejections = new WeakMap<Response, string>();
const matchedRoutes = new WeakMap<Response, string>();

/** Anota por qué el gateway rechazó la petición, para el log de acceso (GWR-17). */
export function markRejection(response: Response, reason: string): void {
  rejections.set(response, reason);
}

/** Anota el prefijo de la tabla que atendió la petición; el log nunca lleva la URL completa. */
export function markRoute(response: Response, prefix: string): void {
  matchedRoutes.set(response, prefix);
}

/**
 * Una línea JSON por petición, incluidos los rechazos (GWR-17). Nunca registra cuerpos, query
 * ni cabeceras: solo método, prefijo, estado, latencia, IP y motivo del rechazo.
 */
export function accessLogMiddleware(logger: Logger) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const startedAt = process.hrtime.bigint();
    // Se toma ahora: más adelante el gateway reescribe x-forwarded-for antes de reenviar.
    const ip = request.ip;
    response.once('finish', () => {
      const durationMs = Number((process.hrtime.bigint() - startedAt) / NANOSECONDS_PER_MILLISECOND);
      logger.info(
        {
          correlationId: response.getHeader(CORRELATION_ID_HEADER),
          method: request.method,
          route: matchedRoutes.get(response) ?? UNMATCHED_ROUTE,
          status: response.statusCode,
          durationMs,
          ip,
          rejectReason: rejections.get(response),
        },
        'acceso',
      );
    });
    next();
  };
}
