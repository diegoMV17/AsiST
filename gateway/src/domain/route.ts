/**
 * Una entrada de la tabla de rutas del gateway: todo lo que empiece por `prefix` (por segmento
 * completo) se reenvía a `target`. El gateway no tiene lógica de negocio; esta es su única regla.
 */
export interface RouteDefinition {
  readonly prefix: string;
  readonly target: URL;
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
