import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

const MAX_CORRELATION_ID_LENGTH = 128;
// Solo caracteres seguros: evita inyección en logs (saltos de línea) y en cabeceras.
const CORRELATION_ID_PATTERN = new RegExp(`^[A-Za-z0-9._:-]{1,${String(MAX_CORRELATION_ID_LENGTH)}}$`);

interface CorrelationContext {
  readonly correlationId: string;
}

const storage = new AsyncLocalStorage<CorrelationContext>();

export function isValidCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && CORRELATION_ID_PATTERN.test(value);
}

export function getCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

export function runWithCorrelationId<T>(correlationId: string, callback: () => T): T {
  return storage.run({ correlationId }, callback);
}

function resolveCorrelationId(request: IncomingMessage): string {
  const received = request.headers[CORRELATION_ID_HEADER];
  return isValidCorrelationId(received) ? received : randomUUID();
}

export type NextFunction = (error?: unknown) => void;

/**
 * Middleware compatible con Express. Reutiliza el id de correlación entrante si es válido
 * (lo propaga el gateway); si falta o no es válido, genera uno nuevo. El id queda disponible
 * con `getCorrelationId()` durante toda la petición y se devuelve en la respuesta.
 */
export function correlationIdMiddleware() {
  return (request: IncomingMessage, response: ServerResponse, next: NextFunction): void => {
    const correlationId = resolveCorrelationId(request);
    response.setHeader(CORRELATION_ID_HEADER, correlationId);
    runWithCorrelationId(correlationId, () => {
      next();
    });
  };
}
