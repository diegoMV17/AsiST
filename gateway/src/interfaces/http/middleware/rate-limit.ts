import { HttpProblem, type Logger } from '@asist/observability';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { RATE_LIMIT_WINDOW_MS } from '../../../domain/limits.js';
import type { RateLimitConfig } from '../../../infrastructure/config/gateway-config.js';
import { markRejection } from './access-log.js';

const TOO_MANY_REQUESTS = 429;

/** Rutas de credenciales con límite estricto por IP (GWR-10). Desde F2-T10 se suma /api/auth/*. */
export const CREDENTIAL_ROUTES: readonly string[] = ['/api/users/login', '/api/users/register'];

function isCredentialRequest(request: Request): boolean {
  return request.method === 'POST' && CREDENTIAL_ROUTES.includes(request.path);
}

function createLimiter(options: { limit: number; logger: Logger; skip?: (request: Request) => boolean }): RequestHandler {
  return rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    limit: options.limit,
    standardHeaders: 'draft-6',
    legacyHeaders: false,
    // La IP sale de req.ip, que respeta `trust proxy` con el número exacto de saltos (GWR-10).
    // Ignorar X-Forwarded-For cuando no hay proxy de confianza es justo lo que se busca.
    validate: { xForwardedForHeader: false },
    logger: options.logger,
    ...(options.skip === undefined ? {} : { skip: options.skip }),
    handler: (_request: Request, response: Response, next: NextFunction) => {
      markRejection(response, 'rate-limit');
      next(new HttpProblem({ status: TOO_MANY_REQUESTS }));
    },
  });
}

/** Límite global y límite de credenciales, en ese orden. Memoria local: ver R-GW2. */
export function rateLimitMiddlewares(config: RateLimitConfig, logger: Logger): RequestHandler[] {
  return [
    createLimiter({ limit: config.globalPerMinute, logger }),
    createLimiter({
      limit: config.credentialsPerMinute,
      logger,
      skip: (request) => !isCredentialRequest(request),
    }),
  ];
}
