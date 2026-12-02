import type { NextFunction, Request, RequestHandler, Response } from 'express';
import helmet from 'helmet';

const ONE_YEAR_SECONDS = 31_536_000;

/** Helmet con la política de una API JSON sin HTML (GWR-18). HSTS solo detrás de TLS. */
export function securityHeadersMiddleware(hstsEnabled: boolean): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    strictTransportSecurity: hstsEnabled ? { maxAge: ONE_YEAR_SECONDS, includeSubDomains: true } : false,
  });
}

/** Ninguna respuesta de la API se guarda en cachés intermedios ni del dispositivo (GWR-07). */
export function noStoreMiddleware() {
  return (_request: Request, response: Response, next: NextFunction): void => {
    response.setHeader('cache-control', 'no-store');
    next();
  };
}
