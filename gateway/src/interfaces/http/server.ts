import { createServer, type Server } from 'node:http';
import { MAX_REQUEST_HEADERS } from '../../domain/limits.js';
import { createApp, type GatewayDependencies } from './app.js';
import { createUpgradeHandler } from './websocket.js';

const CONNECTIONS_CHECK_INTERVAL_MS = 1_000;

/**
 * Servidor HTTP del gateway con tiempos explícitos contra slowloris (GWR-22) y el parser
 * estricto de Node (sin `insecureHTTPParser` ni `maxHeaderSize` aumentado, GWR-06).
 */
export function createGatewayServer(dependencies: GatewayDependencies): Server {
  const { timeouts } = dependencies.config;
  const app = createApp(dependencies);
  const server = createServer(
    {
      headersTimeout: timeouts.headersMs,
      requestTimeout: timeouts.requestMs,
      keepAliveTimeout: timeouts.keepAliveMs,
      // Por defecto Node revisa los tiempos cada 30 s; así se cumplen con ~1 s de margen.
      connectionsCheckingInterval: CONNECTIONS_CHECK_INTERVAL_MS,
      insecureHTTPParser: false,
    },
    (request, response) => {
      app(request, response);
    },
  );
  // Una más que el máximo para poder detectar el exceso y responder 431 en vez de truncar.
  server.maxHeadersCount = MAX_REQUEST_HEADERS + 1;
  server.on(
    'upgrade',
    createUpgradeHandler({
      routes: dependencies.config.routes,
      allowedOrigins: dependencies.config.allowedOrigins,
      logger: dependencies.logger,
    }),
  );
  return server;
}
