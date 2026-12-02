import type { Level } from 'pino';
import type { GatewayTimeouts } from '../../domain/limits.js';
import type { RouteDefinition } from '../../domain/route.js';

export interface RateLimitConfig {
  /** GWR-10: peticiones por minuto y por IP en todo el gateway. */
  readonly globalPerMinute: number;
  /** GWR-10: peticiones por minuto y por IP en login y registro. */
  readonly credentialsPerMinute: number;
}

/** Todo lo que el gateway necesita para atender peticiones; lo arma `main.ts`. */
export interface GatewayConfig {
  readonly port: number;
  readonly routes: readonly RouteDefinition[];
  /** GWR-12: orígenes web permitidos. Vacío = ningún navegador (la app nativa no manda `Origin`). */
  readonly allowedOrigins: readonly string[];
  /** GWR-10: saltos de proxy de confianza delante del gateway (0 en local). Nunca `true`. */
  readonly trustProxyHops: number;
  readonly rateLimit: RateLimitConfig;
  /** GWR-18: HSTS solo cuando el gateway está detrás de TLS. */
  readonly hstsEnabled: boolean;
  readonly logLevel: Level;
  readonly timeouts: GatewayTimeouts;
}
