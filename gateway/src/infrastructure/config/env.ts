import { z } from 'zod';
import { DEFAULT_TIMEOUTS } from '../../domain/limits.js';
import type { GatewayConfig } from './gateway-config.js';
import { InvalidConfigError } from './invalid-config-error.js';
import { parseRouteTable } from './route-table.js';

export { InvalidConfigError } from './invalid-config-error.js';

const MAX_PORT = 65_535;
const MAX_TRUSTED_HOPS = 5;
const DEFAULT_PORT = 8080;
const DEFAULT_GLOBAL_LIMIT = 100;
const DEFAULT_CREDENTIALS_LIMIT = 5;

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
  CORS_ALLOWED_ORIGINS: originListSchema,
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(MAX_TRUSTED_HOPS).default(0),
  RATE_LIMIT_GLOBAL_PER_MINUTE: z.coerce.number().int().positive().default(DEFAULT_GLOBAL_LIMIT),
  RATE_LIMIT_CREDENTIALS_PER_MINUTE: z.coerce.number().int().positive().default(DEFAULT_CREDENTIALS_LIMIT),
  HSTS_ENABLED: booleanFlagSchema,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

/**
 * Valida el entorno y la tabla de rutas (`routeTable`, el contenido de `config/routes.json`).
 * Si algo no es válido lanza y el gateway no arranca (falla cerrado).
 */
export function loadConfig(env: NodeJS.ProcessEnv, routeTable: unknown): GatewayConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new InvalidConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  const values = parsed.data;
  return {
    port: values.PORT,
    routes: parseRouteTable(routeTable, env),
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
