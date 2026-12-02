/**
 * Patrones que el gateway no reenvía nunca (GWR-03): recorrido de directorios, separadores
 * codificados y barras dobles que el destino podría normalizar distinto que la tabla.
 */
const UNSAFE_PATH_PATTERN = /\.\.|%2e|%2f|%5c|\\|\/\//i;

/** La petición debe venir en forma de origen (`/ruta`); la forma absoluta se rechaza (GWR-15). */
export function isOriginForm(rawUrl: string): boolean {
  return rawUrl.startsWith('/');
}

/** Revisa solo la ruta (antes de `?`): la query es del servicio. */
export function hasUnsafePath(rawUrl: string): boolean {
  const [path = ''] = rawUrl.split('?', 1);
  return UNSAFE_PATH_PATTERN.test(path);
}
