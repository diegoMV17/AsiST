export const REDACTED = '[REDACTED]';
export const CIRCULAR = '[Circular]';
export const TRUNCATED = '[Truncated]';

const MAX_DEPTH = 12;

/**
 * Fragmentos de nombre de campo que nunca deben llegar a los logs (CLAUDE.md, sección 6).
 * Se comparan contra la clave normalizada, así que también cubren `accessToken`,
 * `refresh_token`, `Contraseña`, `cédula` o `set-cookie`.
 */
const SENSITIVE_KEY_FRAGMENTS: readonly string[] = [
  'authorization',
  'password',
  'contrasena',
  'token',
  'cedula',
  'cookie',
];

const DIACRITICS = /\p{Diacritic}/gu;
const SEPARATORS = /[\s_-]/g;

function normalizeKey(key: string): string {
  return key.normalize('NFD').replace(DIACRITICS, '').replace(SEPARATORS, '').toLowerCase();
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function isTraversable(value: unknown): value is object {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Date) &&
    !(value instanceof Error) &&
    !Buffer.isBuffer(value)
  );
}

function redactNode(value: unknown, depth: number, ancestors: WeakSet<object>): unknown {
  if (!isTraversable(value)) return value;
  if (ancestors.has(value)) return CIRCULAR;
  if (depth >= MAX_DEPTH) return TRUNCATED;

  ancestors.add(value);
  const result = Array.isArray(value)
    ? value.map((item: unknown) => redactNode(item, depth + 1, ancestors))
    : Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
          key,
          isSensitiveKey(key) ? REDACTED : redactNode(child, depth + 1, ancestors),
        ]),
      );
  ancestors.delete(value);
  return result;
}

/**
 * Devuelve una copia del objeto con los campos sensibles reemplazados por `[REDACTED]`,
 * a cualquier profundidad. No modifica el objeto original.
 */
export function redactSensitiveFields(value: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return redactNode(value, 0, new WeakSet()) as Record<string, unknown>;
}
