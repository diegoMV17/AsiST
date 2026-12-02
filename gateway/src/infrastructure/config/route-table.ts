import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ROUTE_METHODS, prefixesOverlap, type RouteDefinition } from '../../domain/route.js';
import { InvalidConfigError } from './invalid-config-error.js';
import { serviceUrlSchema } from './service-url.js';

/** Prefijos válidos: `/api/<segmentos en minúscula>` o el de Socket.IO. */
const PREFIX_PATTERN = /^\/api(\/[a-z0-9-]+)+$/;
const SOCKET_IO_PREFIX = '/socket.io';
const SERVICE_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
const URL_ENV_PATTERN = /^[A-Z][A-Z0-9_]*_URL$/;

/** Archivo de rutas por defecto: `gateway/config/routes.json`, igual desde `src/` y `dist/`. */
export const DEFAULT_ROUTES_FILE = new URL('../../../config/routes.json', import.meta.url);

const routeSchema = z
  .object({
    prefix: z.string().refine((prefix) => PREFIX_PATTERN.test(prefix) || prefix === SOCKET_IO_PREFIX, {
      error: 'El prefijo debe ser /api/<segmentos en minúscula> o /socket.io',
    }),
    service: z.string().regex(SERVICE_NAME_PATTERN),
    methods: z
      .array(z.enum(ROUTE_METHODS))
      .min(1)
      .refine((methods) => new Set(methods).size === methods.length, { error: 'Métodos repetidos' }),
    // Fail closed: una ruta "required" sin verificación JWT quedaría abierta. Se habilita en F2-T07.
    auth: z.literal('public', { error: 'auth "required" no está soportado hasta F2-T07' }),
    websocket: z.boolean(),
  })
  .strict();

const routeTableSchema = z
  .object({
    services: z.record(z.string().regex(SERVICE_NAME_PATTERN), z.string().regex(URL_ENV_PATTERN)),
    routes: z.array(routeSchema).min(1),
  })
  .strict();

type RouteTableDocument = z.infer<typeof routeTableSchema>;

function issuesOf(error: z.ZodError, scope: string): string[] {
  return error.issues.map((issue) => `${scope}${issue.path.join('.')}: ${issue.message}`);
}

function overlappingPrefixes(document: RouteTableDocument): string[] {
  const prefixes = document.routes.map((route) => route.prefix);
  return prefixes.flatMap((prefix, index) =>
    prefixes
      .slice(index + 1)
      .filter((other) => prefixesOverlap(prefix, other))
      .map((other) => `routes: los prefijos ${prefix} y ${other} se solapan`),
  );
}

/** Resuelve la URL de cada servicio desde su variable de entorno. Nunca incluye el valor en errores. */
function resolveServiceUrls(document: RouteTableDocument, env: NodeJS.ProcessEnv): { urls: Map<string, URL>; issues: string[] } {
  const urls = new Map<string, URL>();
  const issues: string[] = [];
  for (const [service, variable] of Object.entries(document.services)) {
    const parsed = serviceUrlSchema.safeParse(env[variable]);
    if (parsed.success) urls.set(service, parsed.data);
    else issues.push(...issuesOf(parsed.error, `${variable}: `));
  }
  return { urls, issues };
}

/**
 * Valida la tabla de rutas (GWR-14) y la combina con las URL de los servicios. Destinos solo por
 * nombre de servicio; prefijos únicos y sin solaparse; si algo falla, lanza (falla cerrado).
 */
export function parseRouteTable(document: unknown, env: NodeJS.ProcessEnv): RouteDefinition[] {
  const parsed = routeTableSchema.safeParse(document);
  if (!parsed.success) throw new InvalidConfigError(issuesOf(parsed.error, 'routes.json '));
  const table = parsed.data;
  const { urls, issues } = resolveServiceUrls(table, env);
  issues.push(...overlappingPrefixes(table));
  const routes: RouteDefinition[] = [];
  for (const route of table.routes) {
    const target = urls.get(route.service);
    if (target !== undefined) {
      routes.push({ ...route, methods: new Set(route.methods), target });
    } else if (!Object.hasOwn(table.services, route.service)) {
      issues.push(`routes: el servicio ${route.service} de ${route.prefix} no está en services`);
    }
  }
  if (issues.length > 0) throw new InvalidConfigError(issues);
  return routes;
}

/** Lee el archivo JSON de rutas; un archivo ausente o mal formado también falla cerrado. */
export function readRouteTableFile(location: URL | string): unknown {
  try {
    return JSON.parse(readFileSync(location, 'utf8')) as unknown;
  } catch (error) {
    throw new InvalidConfigError([`No se pudo leer la tabla de rutas: ${error instanceof Error ? error.message : 'error desconocido'}`]);
  }
}
