import { HttpProblem } from '@asist/observability';
import type { NextFunction, Request, Response } from 'express';
import { hasUnsafePath, isOriginForm } from '../../../domain/path-safety.js';
import { markRejection } from './access-log.js';

const BAD_REQUEST = 400;

/**
 * Rechaza con 400, antes de enrutar, las peticiones en forma absoluta (GWR-15) y las rutas con
 * `..`, `%2e`, `%2f`, `%5c`, `\` o `//` (GWR-03). Revisa `req.url` crudo: Express ya lo normaliza
 * en `req.path`.
 */
export function pathSafetyMiddleware() {
  return (request: Request, response: Response, next: NextFunction): void => {
    const rawUrl = request.url;
    if (!isOriginForm(rawUrl)) {
      markRejection(response, 'forma-absoluta');
      next(new HttpProblem({ status: BAD_REQUEST }));
      return;
    }
    if (hasUnsafePath(rawUrl)) {
      markRejection(response, 'ruta-no-normalizada');
      next(new HttpProblem({ status: BAD_REQUEST }));
      return;
    }
    next();
  };
}
