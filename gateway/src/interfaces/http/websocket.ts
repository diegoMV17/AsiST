import type { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import type { Logger } from '@asist/observability';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { MAX_WEBSOCKETS_PER_IP } from '../../domain/limits.js';
import { findRoute, type RouteDefinition } from '../../domain/route.js';

const TOKEN_QUERY_PARAMETERS: readonly string[] = ['token', 'access_token', 'jwt'];

type UpgradeHandler = (request: IncomingMessage, socket: Duplex, head: Buffer) => void;

export interface WebSocketGatewayOptions {
  readonly routes: readonly RouteDefinition[];
  readonly allowedOrigins: readonly string[];
  readonly logger: Logger;
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function carriesTokenInQuery(url: URL): boolean {
  return TOKEN_QUERY_PARAMETERS.some((name) => url.searchParams.has(name));
}

const NOT_FOUND = '404 Not Found';
const BAD_REQUEST = '400 Bad Request';
const FORBIDDEN = '403 Forbidden';
const TOO_MANY_REQUESTS = '429 Too Many Requests';
const UNKNOWN_IP = 'desconocida';

function findRejection(context: {
  request: IncomingMessage;
  url: URL;
  proxyFound: boolean;
  allowedOrigins: ReadonlySet<string>;
}): string | undefined {
  if (!context.proxyFound) return NOT_FOUND;
  if (carriesTokenInQuery(context.url)) return BAD_REQUEST;
  if (!originAllowed(context.request, context.allowedOrigins)) return FORBIDDEN;
  return undefined;
}

function originAllowed(request: IncomingMessage, allowedOrigins: ReadonlySet<string>): boolean {
  const origin = request.headers.origin;
  return origin === undefined || allowedOrigins.has(origin);
}

/** Cuenta conexiones abiertas por IP y libera el cupo cuando el socket se cierra (GWR-24). */
class ConnectionCounter {
  private readonly openByIp = new Map<string, number>();

  tryAcquire(ip: string, socket: Duplex): boolean {
    const open = this.openByIp.get(ip) ?? 0;
    if (open >= MAX_WEBSOCKETS_PER_IP) return false;
    this.openByIp.set(ip, open + 1);
    socket.once('close', () => {
      this.release(ip);
    });
    return true;
  }

  private release(ip: string): void {
    const remaining = (this.openByIp.get(ip) ?? 1) - 1;
    if (remaining <= 0) this.openByIp.delete(ip);
    else this.openByIp.set(ip, remaining);
  }
}

/**
 * Proxy WebSocket (GWR-24). Solo acepta `upgrade` en rutas con `websocket: true`; en la fase 1
 * no hay ninguna, así que todo upgrade se rechaza. Cuando chat-service exista (F4-T05) basta
 * con marcar su ruta en la tabla.
 */
export function createUpgradeHandler(options: WebSocketGatewayOptions): UpgradeHandler {
  const allowedOrigins = new Set(options.allowedOrigins);
  const counter = new ConnectionCounter();
  const proxies = new Map(
    options.routes
      .filter((route) => route.websocket)
      .map((route) => [route, createProxyMiddleware({ target: route.target.origin, changeOrigin: true, ws: true, xfwd: false })]),
  );

  return (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://gateway.invalid');
    const route = findRoute(options.routes, url.pathname);
    const proxy = route === undefined ? undefined : proxies.get(route);
    const rejection = findRejection({ request, url, proxyFound: proxy !== undefined, allowedOrigins });
    // Node entrega un net.Socket en `upgrade` sobre HTTP/1.1; cualquier otra cosa se descarta.
    if (!(socket instanceof Socket)) {
      socket.destroy();
      return;
    }
    if (rejection !== undefined || proxy === undefined) {
      refuse(socket, rejection ?? NOT_FOUND);
      return;
    }
    const ip = request.socket.remoteAddress ?? UNKNOWN_IP;
    if (!counter.tryAcquire(ip, socket)) {
      refuse(socket, TOO_MANY_REQUESTS);
      return;
    }
    options.logger.info({ route: route?.prefix }, 'Conexión WebSocket aceptada');
    proxy.upgrade(request, socket, head);
  };
}
