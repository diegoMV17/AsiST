import { HttpProblem, correlationIdMiddleware, problemDetailsHandler, type Logger } from '@asist/observability';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { allowsMethod, findRoute } from '../../domain/route.js';
import type { GatewayConfig } from '../../infrastructure/config/gateway-config.js';
import { gatewayErrorMapper } from './gateway-errors.js';
import { accessLogMiddleware, markRejection, markRoute } from './middleware/access-log.js';
import { publicCorrelationIdFilter } from './middleware/correlation.js';
import { corsMiddleware } from './middleware/cors.js';
import { forwardedHeadersMiddleware } from './middleware/forwarded-headers.js';
import { pathSafetyMiddleware } from './middleware/path-safety.js';
import { rateLimitMiddlewares } from './middleware/rate-limit.js';
import { requestGuardsMiddleware } from './middleware/request-guards.js';
import { noStoreMiddleware, securityHeadersMiddleware } from './middleware/security-headers.js';
import { createRouteProxy } from './proxy/route-proxy.js';

const NOT_FOUND = 404;
const METHOD_NOT_ALLOWED = 405;

export interface GatewayDependencies {
  readonly config: GatewayConfig;
  readonly logger: Logger;
}

/** Reenvía al destino de la tabla; si ninguna ruta casa, sigue hacia el 404. */
function routeDispatcher(config: GatewayConfig) {
  const forwardHeaders = forwardedHeadersMiddleware();
  const proxies = new Map(
    config.routes.map((route) => [route, createRouteProxy(route, { upstreamTimeoutMs: config.timeouts.upstreamMs })]),
  );
  return (request: Request, response: Response, next: NextFunction): void => {
    const route = findRoute(config.routes, request.path);
    const proxy = route === undefined ? undefined : proxies.get(route);
    if (route === undefined || proxy === undefined) {
      next();
      return;
    }
    markRoute(response, route.prefix);
    if (!allowsMethod(route, request.method)) {
      // GWR-03: cada ruta declara sus métodos; el resto no llega al destino.
      response.setHeader('allow', [...route.methods].join(', '));
      markRejection(response, 'metodo-no-permitido');
      next(new HttpProblem({ status: METHOD_NOT_ALLOWED }));
      return;
    }
    forwardHeaders(request, response, () => {
      proxy(request, response, next);
    });
  };
}

function notFound(_request: Request, response: Response, next: NextFunction): void {
  markRejection(response, 'ruta-desconocida');
  next(new HttpProblem({ status: NOT_FOUND }));
}

/**
 * Cadena del gateway (docs/threat-model/gateway.md, sección 3): correlación y log, cabeceras de
 * seguridad, forma de la ruta, /health, CORS, rate limit, validación de la petición, proxy y errores RFC 9457.
 */
export function createApp(dependencies: GatewayDependencies): Express {
  const { config, logger } = dependencies;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);
  // Rutas sensibles a mayúsculas y por segmento exacto, igual que la tabla (GWR-03).
  app.set('case sensitive routing', true);
  app.set('strict routing', true);

  app.use(publicCorrelationIdFilter(), correlationIdMiddleware(), accessLogMiddleware(logger));
  app.use(securityHeadersMiddleware(config.hstsEnabled), noStoreMiddleware());
  app.use(pathSafetyMiddleware());
  app.get('/health', (_request, response) => {
    response.json({ status: 'ok' });
  });
  app.use(corsMiddleware(config.allowedOrigins));
  app.use(...rateLimitMiddlewares(config.rateLimit, logger));
  app.use(requestGuardsMiddleware());
  app.use(routeDispatcher(config));
  app.use(notFound);
  app.use(problemDetailsHandler({ logger, mappers: [gatewayErrorMapper] }));
  return app;
}
