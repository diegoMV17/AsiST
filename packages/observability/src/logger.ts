import { pino, stdSerializers, type DestinationStream, type Level, type Logger } from 'pino';
import { getCorrelationId } from './correlation.js';
import { redactSensitiveFields } from './redaction.js';

export type { Logger } from 'pino';

export interface LoggerOptions {
  /** Nombre del servicio, p. ej. `auth-service`. Va en cada línea de log. */
  readonly service: string;
  readonly level?: Level | 'silent';
  /** Destino alternativo (pruebas). Por defecto, stdout. */
  readonly destination?: DestinationStream;
}

const DEFAULT_LEVEL: Level = 'info';

/** Logger JSON con id de correlación automático y redacción de campos sensibles. */
export function createLogger(options: LoggerOptions): Logger {
  const pinoOptions = {
    level: options.level ?? DEFAULT_LEVEL,
    base: { service: options.service },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: stdSerializers.err, error: stdSerializers.err },
    formatters: {
      level: (label: string) => ({ level: label }),
      log: (object: Record<string, unknown>) => redactSensitiveFields(object),
    },
    mixin: () => {
      const correlationId = getCorrelationId();
      return correlationId === undefined ? {} : { correlationId };
    },
  };
  return options.destination === undefined ? pino(pinoOptions) : pino(pinoOptions, options.destination);
}
