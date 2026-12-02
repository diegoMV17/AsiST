import { HttpProblem, type ErrorMapper } from '@asist/observability';

const PAYLOAD_TOO_LARGE = 413;
const BAD_GATEWAY = 502;
const GATEWAY_TIMEOUT = 504;

/** El body superó el máximo mientras se transmitía al destino (GWR-04). */
export class PayloadTooLargeError extends Error {
  constructor() {
    super('El body supera el máximo permitido');
    this.name = 'PayloadTooLargeError';
  }
}

/** El destino no respondió a tiempo (GWR-22). */
export class UpstreamTimeoutError extends Error {
  constructor() {
    super('El destino no respondió a tiempo');
    this.name = 'UpstreamTimeoutError';
  }
}

/** No se pudo hablar con el destino. La causa (con host y código de Node) solo va al log. */
export class UpstreamUnavailableError extends Error {
  constructor(cause: unknown) {
    super('No se pudo contactar al destino', { cause });
    this.name = 'UpstreamUnavailableError';
  }
}

/** El destino respondió 5xx: el cliente recibe un cuerpo genérico con el mismo estado (GWR-19). */
export class UpstreamServerError extends Error {
  constructor(readonly upstreamStatus: number) {
    super(`El destino respondió ${String(upstreamStatus)}`);
    this.name = 'UpstreamServerError';
  }
}

/** Traduce los errores del proxy a Problem Details sin detalles internos (GWR-16). */
export const gatewayErrorMapper: ErrorMapper = (error) => {
  if (error instanceof PayloadTooLargeError) return new HttpProblem({ status: PAYLOAD_TOO_LARGE });
  if (error instanceof UpstreamTimeoutError) return new HttpProblem({ status: GATEWAY_TIMEOUT });
  if (error instanceof UpstreamServerError) return new HttpProblem({ status: error.upstreamStatus });
  if (error instanceof UpstreamUnavailableError) return new HttpProblem({ status: BAD_GATEWAY });
  return undefined;
};

/** Errores que el gateway ya clasificó; cualquier otro error del proxy es un destino inalcanzable. */
export function asProxyError(error: unknown): Error {
  const known =
    error instanceof PayloadTooLargeError ||
    error instanceof UpstreamTimeoutError ||
    error instanceof UpstreamServerError;
  return known ? error : new UpstreamUnavailableError(error);
}
