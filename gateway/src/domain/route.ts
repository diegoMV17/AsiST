export const ROUTE_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type RouteMethod = (typeof ROUTE_METHODS)[number];

/** `required` exige token válido en el gateway; llega con la verificación JWT (F2-T07). */
export type RouteAuth = 'public' | 'required';

/**
 * Una entrada de la tabla de rutas del gateway (GWR-14): todo lo que empiece por `prefix` (por
 * segmento completo) se reenvía al servicio `service`, cuya URL es `target`. El gateway no tiene
 * lógica de negocio; esta es su única regla.
 */
export interface RouteDefinition {
  readonly prefix: string;
  readonly service: string;
  readonly target: URL;
  readonly methods: ReadonlySet<RouteMethod>;
  readonly auth: RouteAuth;
  /** Si la ruta acepta `Upgrade: websocket`. Ninguna lo hace en la fase 1 (GWR-24). */
  readonly websocket: boolean;
}

const PATH_SEPARATOR = '/';

/**
 * Compara por segmento completo y distinguiendo mayúsculas: `/api/users` casa con `/api/users`
 * y `/api/users/1`, pero no con `/api/usersx` ni con `/API/users` (GWR-03).
 */
export function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + PATH_SEPARATOR);
}

export function findRoute(routes: readonly RouteDefinition[], path: string): RouteDefinition | undefined {
  return routes.find((route) => matchesPrefix(path, route.prefix));
}

/** `HEAD` va implícito con `GET`. */
export function allowsMethod(route: RouteDefinition, method: string): boolean {
  const effective = method === 'HEAD' ? 'GET' : method;
  return (route.methods as ReadonlySet<string>).has(effective);
}

/** Dos prefijos se solapan si uno casa con el otro: el orden de la tabla decidiría el destino. */
export function prefixesOverlap(first: string, second: string): boolean {
  return matchesPrefix(first, second) || matchesPrefix(second, first);
}
