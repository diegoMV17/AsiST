import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { createProxyMiddleware, type Plugin, type RequestHandler } from 'http-proxy-middleware';
import { MAX_BODY_BYTES } from '../../../domain/limits.js';
import type { RouteDefinition } from '../../../domain/route.js';
import { PayloadTooLargeError, UpstreamServerError, UpstreamTimeoutError, asProxyError } from '../gateway-errors.js';
import { copyUpstreamHeaders } from './response-headers.js';

const FIRST_SERVER_ERROR = 500;

/** Cómo seguir la cadena de Express cuando el proxy termina con error. */
const pendingNext = new WeakMap<IncomingMessage, NextFunction>();

/** Entrega el error a Express una sola vez, aunque el proxy lo reporte por más de una vía. */
function failRequest(request: IncomingMessage, error: unknown): void {
  const next = pendingNext.get(request);
  pendingNext.delete(request);
  next?.(asProxyError(error));
}

/** Cuenta los bytes del body mientras pasan al destino y corta al superar el máximo (GWR-04). */
function limitBodySize(proxyRequest: ClientRequest, request: IncomingMessage, response: ServerResponse): void {
  let receivedBytes = 0;
  const countChunk = (chunk: Buffer): void => {
    receivedBytes += chunk.length;
    if (receivedBytes <= MAX_BODY_BYTES) return;
    request.off('data', countChunk);
    request.unpipe(proxyRequest);
    // El resto del body no se va a leer: la conexión no se puede reutilizar.
    response.setHeader('connection', 'close');
    proxyRequest.destroy(new PayloadTooLargeError());
  };
  request.on('data', countChunk);
}

function respond(proxyResponse: IncomingMessage, request: IncomingMessage, response: ServerResponse): void {
  const status = proxyResponse.statusCode ?? FIRST_SERVER_ERROR;
  if (status >= FIRST_SERVER_ERROR) {
    // El cuerpo del destino puede traer stack o datos internos: se descarta (GWR-19).
    proxyResponse.resume();
    failRequest(request, new UpstreamServerError(status));
    return;
  }
  response.statusCode = status;
  copyUpstreamHeaders(proxyResponse.headers, response);
  proxyResponse.pipe(response);
}

function gatewayPlugin(options: { upstreamTimeoutMs: number }): Plugin {
  return (proxyServer) => {
    proxyServer.on('proxyReq', (proxyRequest, request, response) => {
      proxyRequest.setTimeout(options.upstreamTimeoutMs, () => {
        proxyRequest.destroy(new UpstreamTimeoutError());
      });
      limitBodySize(proxyRequest, request, response);
    });
    proxyServer.on('proxyRes', respond);
    // httpxy avisa los fallos de red solo por este evento; el detalle queda en el log interno.
    proxyServer.on('error', (error, request) => {
      if (request !== undefined) failRequest(request, error);
    });
  };
}

/**
 * Proxy hacia el destino fijo de una ruta (GWR-15): sin `router` ni `pathRewrite`, sin seguir
 * redirecciones y sin `x-forwarded-*` automáticos (los pone `forwardedHeadersMiddleware`). El
 * body pasa como flujo sin leerlo ni modificarlo (GWR-05). La respuesta la arma el gateway para
 * filtrar cabeceras y reemplazar los 5xx.
 */
export function createRouteProxy(
  route: RouteDefinition,
  options: { upstreamTimeoutMs: number },
): (request: Request, response: Response, next: NextFunction) => void {
  const proxy: RequestHandler = createProxyMiddleware({
    target: route.target.origin,
    changeOrigin: true,
    xfwd: false,
    followRedirects: false,
    ws: false,
    selfHandleResponse: true,
    ejectPlugins: true,
    plugins: [gatewayPlugin(options)],
  });
  return (request, response, next) => {
    pendingNext.set(request, next);
    void proxy(request, response, (error?: unknown) => {
      if (error === undefined) next();
      else failRequest(request, error);
    });
  };
}
