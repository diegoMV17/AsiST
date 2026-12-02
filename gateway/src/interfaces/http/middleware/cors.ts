import { CORRELATION_ID_HEADER } from '@asist/observability';
import cors from 'cors';
import type { RequestHandler } from 'express';
import { CORS_MAX_AGE_SECONDS } from '../../../domain/limits.js';

/**
 * CORS con lista blanca exacta (GWR-12): nunca `*`, nunca se refleja un origen que no esté en
 * la lista, `null` nunca está en la lista y no se envían credenciales. Sin `Origin` (la app
 * nativa) no se agregan cabeceras CORS.
 */
export function corsMiddleware(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return cors({
    origin: (origin, callback) => {
      callback(null, origin !== undefined && allowed.has(origin));
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', CORRELATION_ID_HEADER],
    exposedHeaders: [CORRELATION_ID_HEADER],
    maxAge: CORS_MAX_AGE_SECONDS,
  });
}
