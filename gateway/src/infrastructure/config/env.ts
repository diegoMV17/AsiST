import { z } from 'zod';
import { DEFAULT_TIMEOUTS } from '../../domain/limits.js';
import type { RouteDefinition } from '../../domain/route.js';
import type { GatewayConfig } from './gateway-config.js';

const MAX_PORT = 65_535;
const MAX_TRUSTED_HOPS = 5;
const DEFAULT_PORT = 8080;
const DEFAULT_GLOBAL_LIMIT = 100;
const DEFAULT_CREDENTIALS_LIMIT = 5;

/** URL de un servicio interno: solo http(s), sin credenciales, ruta, query ni fragmento. */
export const serviceUrlSchema = z
  .url({ protocol: /^https?$/ })
  .transform((value) => new URL(value))
  .refine((url) => url.username === '' && url.password === '', 'La URL no puede llevar credenciales')
  .refine((url) => url.pathname === '/' && url.search === '' && url.hash === '', 'La URL debe ser solo un origen');

const originSchema = z
  .string()
  .refine((value) => URL.canParse(value) && new URL(value).origin === value, 'Origen inválido (p. ej. https://app.example)');

const originListSchema = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ''),
  )
  .pipe(z.array(originSchema));

const booleanFlagSchema = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_PORT),
  LEGACY_URL: serviceUrlSchema,
  CORS_ALLOWED_ORIGINS: originListSchema,
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(MAX_TRUSTED_HOPS).default(0),
  RATE_LIMIT_GLOBAL_PER_MINUTE: z.coerce.number().int().positive().default(DEFAULT_GLOBAL_LIMIT),
  RATE_LIMIT_CREDENTIALS_PER_MINUTE: z.coerce.number().int().positive().default(DEFAULT_CREDENTIALS_LIMIT),
  HSTS_ENABLED: booleanFlagSchema,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

/** Fase 1: todo lo que existe se reenvía al legado (GWR-02). Sin /api/messages ni /socket.io. */
const LEGACY_PREFIXES = ['/api/users', '/api/vehicles', '/api/trips'] as const;

function legacyRoutes(legacyUrl: URL): RouteDefinition[] {
  return LEGACY_PREFIXES.map((prefix) => ({ prefix, target: legacyUrl, websocket: false }));
}

export class InvalidConfigError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Configuración inválida del gateway: ${issues.join('; ')}`);
    this.name = 'InvalidConfigError';
  }
}

/** Lee y valida el entorno. Si algo no es válido lanza y el gateway no arranca (falla cerrado). */
export function loadConfig(env: NodeJS.ProcessEnv): GatewayConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new InvalidConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  const values = parsed.data;
  return {
    port: values.PORT,
    routes: legacyRoutes(values.LEGACY_URL),
    allowedOrigins: values.CORS_ALLOWED_ORIGINS,
    trustProxyHops: values.TRUST_PROXY_HOPS,
    rateLimit: {
      globalPerMinute: values.RATE_LIMIT_GLOBAL_PER_MINUTE,
      credentialsPerMinute: values.RATE_LIMIT_CREDENTIALS_PER_MINUTE,
    },
    hstsEnabled: values.HSTS_ENABLED,
    logLevel: values.LOG_LEVEL,
    timeouts: DEFAULT_TIMEOUTS,
  };
}
