import { CORRELATION_ID_HEADER } from '@asist/observability';
import type { NextFunction, Request, Response } from 'express';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * En el borde público solo se acepta un id de correlación con forma de UUID (GWR-11). Si el
 * cliente manda otra cosa se descarta y `correlationIdMiddleware` de observability genera uno.
 */
export function publicCorrelationIdFilter() {
  return (request: Request, _response: Response, next: NextFunction): void => {
    const received = request.headers[CORRELATION_ID_HEADER];
    if (typeof received !== 'string' || !UUID_PATTERN.test(received)) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- nombre de cabecera constante
      delete request.headers[CORRELATION_ID_HEADER];
    }
    next();
  };
}
