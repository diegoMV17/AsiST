/** Límites fijos del gateway (docs/threat-model/gateway.md, sección 7). */

/** GWR-04: tamaño máximo del body, contado sobre el flujo. */
export const MAX_BODY_BYTES = 100 * 1024;

/** GWR-06: número máximo de cabeceras por petición. */
export const MAX_REQUEST_HEADERS = 100;

/** GWR-24: conexiones WebSocket simultáneas por IP. */
export const MAX_WEBSOCKETS_PER_IP = 5;

/** GWR-10: ventana del rate limit. */
export const RATE_LIMIT_WINDOW_MS = 60_000;

/** GWR-12: tiempo que el navegador guarda la respuesta del preflight. */
export const CORS_MAX_AGE_SECONDS = 600;

export interface GatewayTimeouts {
  /** GWR-22: tiempo para recibir todas las cabeceras (slowloris). */
  readonly headersMs: number;
  /** GWR-22: tiempo para recibir la petición completa. */
  readonly requestMs: number;
  readonly keepAliveMs: number;
  /** GWR-22: tiempo máximo de espera de la respuesta del destino; al vencer, 504. */
  readonly upstreamMs: number;
}

export const DEFAULT_TIMEOUTS: GatewayTimeouts = {
  headersMs: 10_000,
  requestMs: 30_000,
  keepAliveMs: 5_000,
  upstreamMs: 10_000,
};
