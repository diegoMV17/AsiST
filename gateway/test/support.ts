import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { Writable } from 'node:stream';
import { createLogger } from '@asist/observability';
import { DEFAULT_TIMEOUTS } from '../src/domain/limits.js';
import type { RouteDefinition } from '../src/domain/route.js';
import type { GatewayConfig } from '../src/infrastructure/config/gateway-config.js';
import { DEFAULT_ROUTES_FILE, parseRouteTable, readRouteTableFile } from '../src/infrastructure/config/route-table.js';
import { createGatewayServer } from '../src/interfaces/http/server.js';

/** Destino en memoria para leer las líneas JSON que escribe el logger. */
export class MemoryDestination extends Writable {
  readonly lines: Record<string, unknown>[] = [];

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void): void {
    this.lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
    callback();
  }

  get raw(): string {
    return this.lines.map((line) => JSON.stringify(line)).join('\n');
  }
}

export interface ReceivedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
}

type UpstreamHandler = (request: IncomingMessage, response: ServerResponse, body: Buffer) => void;

const defaultHandler: UpstreamHandler = (_request, response) => {
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ ok: true }));
};

/** Servidor que hace de legado: registra lo que recibe y responde según `handler`. */
export class FakeUpstream {
  readonly received: ReceivedRequest[] = [];
  handler: UpstreamHandler = defaultHandler;
  private readonly server: Server;

  constructor() {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const body = Buffer.concat(chunks);
        this.received.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers, body });
        this.handler(request, response, body);
      });
    });
  }

  get url(): URL {
    const { port } = this.server.address() as AddressInfo;
    return new URL(`http://127.0.0.1:${String(port)}`);
  }

  get rawServer(): Server {
    return this.server;
  }

  async start(): Promise<void> {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => { resolve(); }));
  }
}

/** Las rutas reales de `config/routes.json`, apuntando el legado a `target`. */
export function legacyRoutes(target: URL): RouteDefinition[] {
  return parseRouteTable(readRouteTableFile(DEFAULT_ROUTES_FILE), { LEGACY_URL: target.origin });
}

/** Una ruta suelta para pruebas, con los métodos de escritura y lectura habituales. */
export function testRoute(prefix: string, target: URL, overrides: Partial<RouteDefinition> = {}): RouteDefinition {
  return {
    prefix,
    service: 'prueba',
    target,
    methods: new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    auth: 'public',
    websocket: false,
    ...overrides,
  };
}

export function testConfig(overrides: Partial<GatewayConfig> & Pick<GatewayConfig, 'routes'>): GatewayConfig {
  return {
    port: 0,
    allowedOrigins: ['https://app.asist.test'],
    trustProxyHops: 0,
    rateLimit: { globalPerMinute: 1_000, credentialsPerMinute: 5 },
    hstsEnabled: false,
    logLevel: 'info',
    timeouts: DEFAULT_TIMEOUTS,
    ...overrides,
  };
}

export interface TestGateway {
  readonly server: Server;
  readonly logs: MemoryDestination;
  readonly port: number;
  stop(): Promise<void>;
}

export async function startGateway(config: GatewayConfig): Promise<TestGateway> {
  const logs = new MemoryDestination();
  const logger = createLogger({ service: 'gateway', level: 'debug', destination: logs });
  const server = createGatewayServer({ config, logger });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    server,
    logs,
    port,
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => { resolve(); }));
    },
  };
}

/** Envía bytes crudos (para peticiones que Supertest normalizaría) y devuelve la respuesta completa. */
export async function rawRequest(port: number, payload: string): Promise<string> {
  const socket = connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(payload);
  const chunks: Buffer[] = [];
  socket.on('data', (chunk: Buffer) => chunks.push(chunk));
  await Promise.race([once(socket, 'close'), once(socket, 'end')]);
  return Buffer.concat(chunks).toString();
}
