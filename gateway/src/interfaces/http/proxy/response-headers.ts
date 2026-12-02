import type { IncomingHttpHeaders, ServerResponse } from 'node:http';

/** Cabeceras del destino que nunca llegan al cliente (GWR-18) y las de un solo salto (RFC 9110). */
const BLOCKED_RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  'x-powered-by',
  'server',
  'set-cookie',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
const CORS_HEADER_PREFIX = 'access-control-';

function isBlocked(name: string): boolean {
  return BLOCKED_RESPONSE_HEADERS.has(name) || name.startsWith(CORS_HEADER_PREFIX);
}

/**
 * Copia las cabeceras del destino a la respuesta. Las que el gateway ya puso (Helmet, CORS,
 * `cache-control`, id de correlación) mandan: el destino no puede reemplazarlas.
 */
export function copyUpstreamHeaders(upstream: IncomingHttpHeaders, response: ServerResponse): void {
  for (const [name, value] of Object.entries(upstream)) {
    if (value === undefined || isBlocked(name) || response.hasHeader(name)) continue;
    response.setHeader(name, value);
  }
}
