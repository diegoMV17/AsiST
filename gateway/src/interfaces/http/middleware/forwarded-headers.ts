import { CORRELATION_ID_HEADER } from '@asist/observability';
import type { NextFunction, Request, Response } from 'express';

/**
 * Únicas cabeceras del cliente que llegan al destino (GWR-09). Todo lo demás se borra, incluidas
 * las de identidad interna (`x-user-*`, `x-internal-*`), `forwarded`, `x-real-ip`,
 * `x-forwarded-*`, `x-original-url`, `x-rewrite-url`, `x-http-method-override`, `cookie`,
 * `proxy-authorization` y `expect` (GWR-08). `host` lo fija el proxy con el del destino.
 */
export const FORWARDED_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  'authorization',
  'content-type',
  'content-length',
  'transfer-encoding',
  'accept',
  'accept-language',
  'user-agent',
]);

/** Deja solo las cabeceras permitidas y pone las del gateway: IP, protocolo e id de correlación. */
export function forwardedHeadersMiddleware() {
  return (request: Request, response: Response, next: NextFunction): void => {
    // Se leen antes de borrar: con `trust proxy` > 0 salen de x-forwarded-*.
    const clientIp = request.ip ?? '';
    const protocol = request.protocol;
    for (const name of Object.keys(request.headers)) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- lista blanca explícita
      if (!FORWARDED_REQUEST_HEADERS.has(name)) delete request.headers[name];
    }
    request.headers['x-forwarded-for'] = clientIp;
    request.headers['x-forwarded-proto'] = protocol;
    request.headers[CORRELATION_ID_HEADER] = String(response.getHeader(CORRELATION_ID_HEADER));
    next();
  };
}
