import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from 'pino';
import { CORRELATION_ID_HEADER, getCorrelationId, type NextFunction } from './correlation.js';
import {
  HttpProblem,
  PROBLEM_JSON_CONTENT_TYPE,
  defaultTitleFor,
  internalServerProblem,
  isHttpErrorStatus,
  isServerErrorStatus,
} from './problem-details.js';

/**
 * Traduce un error conocido (p. ej. un error de dominio) a `HttpProblem`.
 * Devuelve `undefined` si no lo reconoce, para que lo intente el siguiente.
 */
export type ErrorMapper = (error: unknown) => HttpProblem | undefined;

export interface ProblemDetailsHandlerOptions {
  readonly logger: Logger;
  readonly mappers?: readonly ErrorMapper[];
}

interface ExposableHttpError {
  readonly status: number;
  readonly expose: true;
}

function isExposableHttpError(error: unknown): error is ExposableHttpError {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as Partial<Record<keyof ExposableHttpError, unknown>>;
  return (
    candidate.expose === true &&
    typeof candidate.status === 'number' &&
    isHttpErrorStatus(candidate.status) &&
    !isServerErrorStatus(candidate.status)
  );
}

/**
 * Errores 4xx de `http-errors` (los que lanzan `express.json()` y similares, p. ej. 413 o 400).
 * Solo se usa el código: el mensaje original no se envía al cliente.
 */
export const httpErrorMapper: ErrorMapper = (error) =>
  isExposableHttpError(error) ? new HttpProblem({ status: error.status, title: defaultTitleFor(error.status) }) : undefined;

function toHttpProblem(error: unknown, mappers: readonly ErrorMapper[]): HttpProblem {
  if (error instanceof HttpProblem) return error;
  for (const mapper of mappers) {
    const problem = mapper(error);
    if (problem !== undefined) return problem;
  }
  return internalServerProblem(error);
}

// Express reescribe `url` dentro de sub-routers; `originalUrl` conserva la ruta pedida.
function requestPath(request: IncomingMessage & { readonly originalUrl?: string }): string | undefined {
  const url = request.originalUrl ?? request.url;
  return url?.split('?')[0];
}

function logProblem(logger: Logger, problem: HttpProblem, error: unknown): void {
  if (isServerErrorStatus(problem.status)) {
    logger.error({ err: error, status: problem.status }, 'Error no controlado en la petición');
    return;
  }
  logger.warn({ status: problem.status, type: problem.type }, problem.title);
}

/**
 * Middleware de errores compatible con Express. Responde siempre `application/problem+json`
 * sin stack ni mensajes internos, e incluye el id de correlación para soporte.
 */
export function problemDetailsHandler(options: ProblemDetailsHandlerOptions) {
  const mappers = [...(options.mappers ?? []), httpErrorMapper];

  // Express reconoce un manejador de errores por tener exactamente cuatro parámetros.
  // eslint-disable-next-line max-params
  return (error: unknown, request: IncomingMessage, response: ServerResponse, next: NextFunction): void => {
    if (response.headersSent) {
      next(error);
      return;
    }
    const problem = toHttpProblem(error, mappers);
    logProblem(options.logger, problem, error);

    const correlationId = getCorrelationId();
    const body = problem.toProblemDetails(requestPath(request));
    response.statusCode = problem.status;
    response.setHeader('content-type', PROBLEM_JSON_CONTENT_TYPE);
    if (correlationId !== undefined) response.setHeader(CORRELATION_ID_HEADER, correlationId);
    response.end(JSON.stringify(correlationId === undefined ? body : { ...body, correlationId }));
  };
}
