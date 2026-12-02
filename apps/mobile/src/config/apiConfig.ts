// URL base de la API. En la fase 1 apunta al gateway (o al legacy mientras el gateway no exista).
// Expo solo incrusta en el bundle las variables EXPO_PUBLIC_* leídas con acceso literal
// (process.env.EXPO_PUBLIC_API_URL), por eso no se lee de forma dinámica.
// Todo lo que lleva EXPO_PUBLIC_ queda visible dentro de la app: aquí nunca van secretos.

const ALLOWED_PROTOCOLS: readonly string[] = ['http:', 'https:'];
const SECURE_PROTOCOL = 'https:';
const ROOT_PATH = '/';

export class ApiConfigError extends Error {
  constructor(message: string) {
    super(`EXPO_PUBLIC_API_URL: ${message}. Revisa apps/mobile/.env (plantilla en apps/mobile/.env.example).`);
    this.name = 'ApiConfigError';
  }
}

// Se usa try/catch y no URL.canParse porque el polyfill de URL de Expo no lo garantiza.
function toUrl(value: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new ApiConfigError('no es una URL válida');
  }
}

export function parseApiBaseUrl(rawUrl: string | undefined, requireHttps: boolean): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    throw new ApiConfigError('no está definida');
  }
  const url = toUrl(trimmed);
  if (!ALLOWED_PROTOCOLS.includes(url.protocol)) {
    throw new ApiConfigError('debe usar http o https');
  }
  if (requireHttps && url.protocol !== SECURE_PROTOCOL) {
    throw new ApiConfigError('debe usar https fuera de desarrollo');
  }
  // Solo el origen: Socket.IO interpreta una ruta en la URL como un namespace.
  if (url.username || url.password || url.pathname !== ROOT_PATH || url.search || url.hash) {
    throw new ApiConfigError('debe ser solo protocolo, host y puerto (sin credenciales, ruta ni parámetros)');
  }
  return url.origin;
}

export const API_BASE_URL = parseApiBaseUrl(process.env.EXPO_PUBLIC_API_URL, !__DEV__);
