import { createLogger } from '@asist/observability';
import { loadConfig } from './infrastructure/config/env.js';
import { createGatewayServer } from './interfaces/http/server.js';

const SERVICE_NAME = 'gateway';
const SHUTDOWN_GRACE_MS = 10_000;

function main(): void {
  const bootLogger = createLogger({ service: SERVICE_NAME });
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    // Falla cerrado (LC8): sin configuración válida el gateway no escucha.
    bootLogger.fatal({ err: error }, 'El gateway no arranca');
    process.exitCode = 1;
    return;
  }
  const logger = createLogger({ service: SERVICE_NAME, level: config.logLevel });
  const server = createGatewayServer({ config, logger });
  server.listen(config.port, () => {
    logger.info({ port: config.port, routes: config.routes.map((route) => route.prefix) }, 'Gateway escuchando');
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Apagando el gateway');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

main();
