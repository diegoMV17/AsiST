import { HttpProblem } from '@asist/observability';
import type { NextFunction, Request, Response } from 'express';
import { MAX_BODY_BYTES, MAX_REQUEST_HEADERS } from '../../../domain/limits.js';
import { markRejection } from './access-log.js';

const BAD_REQUEST = 400;
const METHOD_NOT_ALLOWED = 405;
const PAYLOAD_TOO_LARGE = 413;
const UNSUPPORTED_MEDIA_TYPE = 415;
const HEADER_FIELDS_TOO_LARGE = 431;

/** Métodos que el gateway reenvía. `OPTIONS` solo lo responde CORS y nunca llega al destino (GWR-03). */
export const ALLOWED_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);

const METHODS_WITH_JSON_BODY: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH']);
const JSON_CONTENT_TYPE = /^application\/json\s*(;\s*charset=utf-8\s*)?$/i;
// rawHeaders alterna nombre y valor.
const RAW_HEADER_ENTRY_SIZE = 2;

function reject(response: Response, reason: string, status: number): HttpProblem {
  markRejection(response, reason);
  return new HttpProblem({ status });
}

function hasBody(request: Request): boolean {
  const declaredLength = request.headers['content-length'];
  return request.headers['transfer-encoding'] !== undefined || (declaredLength !== undefined && declaredLength !== '0');
}

function findViolation(request: Request, response: Response): HttpProblem | undefined {
  const { headers } = request;
  if (request.rawHeaders.length / RAW_HEADER_ENTRY_SIZE > MAX_REQUEST_HEADERS) {
    return reject(response, 'demasiadas-cabeceras', HEADER_FIELDS_TOO_LARGE);
  }
  if (!ALLOWED_METHODS.has(request.method)) return reject(response, 'metodo-no-permitido', METHOD_NOT_ALLOWED);
  // Node ya rechaza esta combinación en el parser; se repite aquí por si cambia (GWR-06).
  if (headers['content-length'] !== undefined && headers['transfer-encoding'] !== undefined) {
    return reject(response, 'longitud-ambigua', BAD_REQUEST);
  }
  if (headers['content-encoding'] !== undefined) return reject(response, 'body-comprimido', UNSUPPORTED_MEDIA_TYPE);
  if (Number(headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
    return reject(response, 'body-demasiado-grande', PAYLOAD_TOO_LARGE);
  }
  if (METHODS_WITH_JSON_BODY.has(request.method) && hasBody(request) && !JSON_CONTENT_TYPE.test(headers['content-type'] ?? '')) {
    return reject(response, 'tipo-de-contenido', UNSUPPORTED_MEDIA_TYPE);
  }
  return undefined;
}

/**
 * Valida forma, método, tamaño y tipo de la petición antes de tocar ningún destino
 * (GWR-03, GWR-04, GWR-06). No lee el body: eso lo cuenta el proxy al transmitir.
 */
export function requestGuardsMiddleware() {
  return (request: Request, response: Response, next: NextFunction): void => {
    next(findViolation(request, response));
  };
}
