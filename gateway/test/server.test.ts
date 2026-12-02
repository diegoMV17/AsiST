import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_TIMEOUTS } from '../src/domain/limits.js';
import { FakeUpstream, legacyRoutes, rawRequest, startGateway, testConfig, testRoute, type TestGateway } from './support.js';

let upstream: FakeUpstream;
let gateway: TestGateway;

beforeEach(async () => {
  upstream = new FakeUpstream();
  await upstream.start();
});

afterEach(async () => {
  await gateway.stop();
  await upstream.stop();
});

// RFC 6455: la clave del handshake es un nonce de 16 bytes en base64.
const WEBSOCKET_NONCE_BYTES = 16;

function upgradeRequest(path: string, extraHeaders = ''): string {
  const key = randomBytes(WEBSOCKET_NONCE_BYTES).toString('base64');
  return (
    `GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
    `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n${extraHeaders}\r\n`
  );
}

/** Abre un socket, envía el handshake y espera la primera respuesta del gateway. */
async function openUpgrade(port: number, path: string): Promise<{ socket: Socket; head: string }> {
  const socket = connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(upgradeRequest(path));
  const [chunk] = (await once(socket, 'data')) as [Buffer];
  return { socket, head: chunk.toString() };
}

describe('WebSocket apagado en la fase 1 (GWR-24)', () => {
  beforeEach(async () => {
    gateway = await startGateway(testConfig({ routes: legacyRoutes(upstream.url) }));
  });

  it.each(['/api/trips', '/socket.io/?EIO=4&transport=websocket'])('A15: rechaza Upgrade en %s', async (path) => {
    const response = await rawRequest(gateway.port, upgradeRequest(path));
    expect(response).toMatch(/^HTTP\/1\.1 404/);
    expect(upstream.received).toHaveLength(0);
  });
});

describe('WebSocket en una ruta habilitada (preparado para F4-T05)', () => {
  const upgrades: IncomingMessage[] = [];
  const upstreamSockets: Duplex[] = [];

  beforeEach(async () => {
    upgrades.length = 0;
    upstream.rawServer.on('upgrade', (request: IncomingMessage, socket: Duplex) => {
      upgrades.push(request);
      upstreamSockets.push(socket);
      // Como un servidor WebSocket real: si el cliente cierra, cierra su lado.
      socket.on('end', () => socket.end());
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    });
    gateway = await startGateway(
      testConfig({ routes: [testRoute('/socket.io', upstream.url, { websocket: true })] }),
    );
  });

  afterEach(() => {
    for (const socket of upstreamSockets.splice(0)) socket.destroy();
  });

  it('reenvía el upgrade al destino', async () => {
    const { socket, head } = await openUpgrade(gateway.port, '/socket.io/?EIO=4&transport=websocket');
    expect(head).toMatch(/^HTTP\/1\.1 101/);
    expect(upgrades[0]?.headers.host).toBe(upstream.url.host);
    socket.destroy();
  });

  it('rechaza el token en la query', async () => {
    const response = await rawRequest(gateway.port, upgradeRequest('/socket.io/?token=abc'));
    expect(response).toMatch(/^HTTP\/1\.1 400/);
    expect(upgrades).toHaveLength(0);
  });

  it('rechaza un origen fuera de la lista blanca', async () => {
    const response = await rawRequest(gateway.port, upgradeRequest('/socket.io/', 'Origin: https://evil.example\r\n'));
    expect(response).toMatch(/^HTTP\/1\.1 403/);
  });

  it('la sexta conexión simultánea de la misma IP se rechaza y el cupo se libera al cerrar', async () => {
    const open = await Promise.all(Array.from({ length: 5 }, () => openUpgrade(gateway.port, '/socket.io/')));
    expect(open.every(({ head }) => head.startsWith('HTTP/1.1 101'))).toBe(true);
    const sixth = await rawRequest(gateway.port, upgradeRequest('/socket.io/'));
    expect(sixth).toMatch(/^HTTP\/1\.1 429/);

    const first = open[0];
    first?.socket.destroy();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const again = await openUpgrade(gateway.port, '/socket.io/');
    expect(again.head).toMatch(/^HTTP\/1\.1 101/);
    for (const { socket } of [...open, again]) socket.destroy();
  });
});

describe('tiempos del servidor (GWR-22)', () => {
  it('corta un cliente que envía las cabeceras lentamente (slowloris)', async () => {
    gateway = await startGateway(
      testConfig({ routes: legacyRoutes(upstream.url), timeouts: { ...DEFAULT_TIMEOUTS, headersMs: 300, requestMs: 1_000 } }),
    );
    const socket = connect(gateway.port, '127.0.0.1');
    await once(socket, 'connect');
    socket.write('GET /api/trips HTTP/1.1\r\nHost: x\r\n');
    const startedAt = Date.now();
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    await once(socket, 'close');
    expect(Date.now() - startedAt).toBeLessThan(2_500);
    expect(Buffer.concat(chunks).toString()).toMatch(/^HTTP\/1\.1 408/);
    expect(upstream.received).toHaveLength(0);
  });

  it('usa los valores del modelo de amenazas por defecto', async () => {
    gateway = await startGateway(testConfig({ routes: legacyRoutes(upstream.url) }));
    expect(gateway.server.headersTimeout).toBe(10_000);
    expect(gateway.server.requestTimeout).toBe(30_000);
    expect(gateway.server.keepAliveTimeout).toBe(5_000);
    expect(gateway.server.maxHeadersCount).toBe(101);
  });
});
