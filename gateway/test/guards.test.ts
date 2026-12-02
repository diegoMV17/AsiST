import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeUpstream, legacyRoutes, rawRequest, startGateway, testConfig, type TestGateway } from './support.js';

const LIMIT = 100 * 1024;

let upstream: FakeUpstream;
let gateway: TestGateway;

beforeEach(async () => {
  upstream = new FakeUpstream();
  await upstream.start();
  gateway = await startGateway(testConfig({ routes: legacyRoutes(upstream.url) }));
});

afterEach(async () => {
  await gateway.stop();
  await upstream.stop();
});

describe('/health (GWR-13)', () => {
  it('responde exactamente {"status":"ok"} sin tocar destinos', async () => {
    const response = await request(gateway.server).get('/health');
    expect(response.status).toBe(200);
    expect(response.text).toBe('{"status":"ok"}');
    expect(upstream.received).toHaveLength(0);
  });
});

describe('tabla cerrada (GWR-02)', () => {
  it.each(['/api/messages/123', '/api/messages', '/socket.io/?EIO=4&transport=polling', '/.env', '/.git/config', '/metrics', '/internal/x', '/api/usersx', '/API/users'])(
    'A1/A16: %s responde 404 sin contactar al legado',
    async (path) => {
      const response = await request(gateway.server).get(path);
      expect(response.status).toBe(404);
      expect(response.headers['content-type']).toBe('application/problem+json');
      expect(upstream.received).toHaveLength(0);
    },
  );
});

describe('forma de la ruta (GWR-03, GWR-15)', () => {
  it.each(['/api/users/..%2f..%2fhealth', '/api//users', '/api/users/%2E%2E/x', '/api/users/a%5Cb'])(
    'A2: %s responde 400 sin contactar al legado',
    async (path) => {
      const response = await rawRequest(gateway.port, `GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      expect(response).toMatch(/^HTTP\/1\.1 400/);
      expect(upstream.received).toHaveLength(0);
    },
  );

  it('A3: una petición en forma absoluta responde 400 y no sale a esa dirección', async () => {
    const response = await rawRequest(
      gateway.port,
      'GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: 169.254.169.254\r\nConnection: close\r\n\r\n',
    );
    expect(response).toMatch(/^HTTP\/1\.1 400/);
    expect(upstream.received).toHaveLength(0);
  });

  it('A3: forma absoluta que apunta a una ruta de la tabla también se rechaza', async () => {
    const response = await rawRequest(
      gateway.port,
      `GET ${upstream.url.origin}/api/trips HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
    );
    expect(response).toMatch(/^HTTP\/1\.1 400/);
    expect(upstream.received).toHaveLength(0);
  });
});

describe('métodos (GWR-03)', () => {
  it('un método que la ruta no declara responde 405 con Allow', async () => {
    const response = await request(gateway.server).patch('/api/trips/1').set('content-type', 'application/json').send('{}');
    expect(response.status).toBe(405);
    expect(response.headers['allow']).toBe('GET, POST, PUT, DELETE');
    expect(upstream.received).toHaveLength(0);
  });

  it('HEAD se permite donde se permite GET', async () => {
    const response = await request(gateway.server).head('/api/trips');
    expect(response.status).toBe(200);
  });

  it('A9: TRACE responde 405', async () => {
    const response = await rawRequest(gateway.port, 'TRACE /api/trips HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    expect(response).toMatch(/^HTTP\/1\.1 405/);
    expect(upstream.received).toHaveLength(0);
  });

  it('un método inventado lo rechaza el parser de Node con 400', async () => {
    const response = await rawRequest(gateway.port, 'FOO /api/trips HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    expect(response).toMatch(/^HTTP\/1\.1 400/);
    expect(upstream.received).toHaveLength(0);
  });

  it('OPTIONS sin preflight no llega al destino', async () => {
    const response = await request(gateway.server).options('/api/trips');
    expect(response.status).toBe(405);
    expect(upstream.received).toHaveLength(0);
  });
});

describe('tamaño y tipo del body (GWR-04)', () => {
  it('A7: 200 kB con Content-Length responde 413 sin contactar al destino', async () => {
    const response = await request(gateway.server)
      .post('/api/trips')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ texto: 'a'.repeat(2 * LIMIT) }));
    expect(response.status).toBe(413);
    expect(upstream.received).toHaveLength(0);
  });

  it('A7: 200 kB sin Content-Length corta el flujo y responde 413', async () => {
    const chunk = 'a'.repeat(LIMIT);
    const response = await rawRequest(
      gateway.port,
      'POST /api/trips HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n' +
        `${LIMIT.toString(16)}\r\n${chunk}\r\n${LIMIT.toString(16)}\r\n${chunk}\r\n0\r\n\r\n`,
    );
    expect(response).toMatch(/^HTTP\/1\.1 413/);
    expect(response).toMatch(/connection: close/i);
    expect(upstream.received).toHaveLength(0);
  });

  it('acepta exactamente el máximo', async () => {
    const body = JSON.stringify({ t: 'a'.repeat(LIMIT - 8) });
    expect(Buffer.byteLength(body)).toBe(LIMIT);
    const response = await request(gateway.server).post('/api/trips').set('content-type', 'application/json').send(body);
    expect(response.status).toBe(200);
  });

  it.each(['text/plain', 'application/x-www-form-urlencoded', 'application/json; charset=latin1'])(
    'A8: Content-Type %s responde 415',
    async (type) => {
      const response = await request(gateway.server).post('/api/trips').set('content-type', type).send('{}');
      expect(response.status).toBe(415);
      expect(upstream.received).toHaveLength(0);
    },
  );

  it('A8: Content-Encoding gzip responde 415', async () => {
    const response = await request(gateway.server)
      .put('/api/trips/1')
      .set('content-type', 'application/json')
      .set('content-encoding', 'gzip')
      .send('{}');
    expect(response.status).toBe(415);
    expect(upstream.received).toHaveLength(0);
  });

  it.each(['application/json', 'application/json; charset=utf-8', 'Application/JSON;charset=UTF-8'])(
    'acepta Content-Type %s',
    async (type) => {
      const response = await request(gateway.server).put('/api/trips/1').set('content-type', type).send('{}');
      expect(response.status).toBe(200);
    },
  );

  it('POST sin body no exige Content-Type (p. ej. unirse a un viaje)', async () => {
    const response = await request(gateway.server).post('/api/trips/1/passengers/2');
    expect(response.status).toBe(200);
  });
});

describe('parser HTTP (GWR-06)', () => {
  it('A10: Content-Length y Transfer-Encoding a la vez responden 400', async () => {
    const response = await rawRequest(
      gateway.port,
      'POST /api/trips HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n',
    );
    expect(response).toMatch(/^HTTP\/1\.1 400/);
    expect(upstream.received).toHaveLength(0);
  });

  it('101 cabeceras responden 431', async () => {
    const extra = Array.from({ length: 100 }, (_, index) => `X-H${String(index)}: v\r\n`).join('');
    const response = await rawRequest(gateway.port, `GET /api/trips HTTP/1.1\r\nHost: x\r\n${extra}Connection: close\r\n\r\n`);
    expect(response).toMatch(/^HTTP\/1\.1 431/);
    expect(upstream.received).toHaveLength(0);
  });

  it('100 cabeceras pasan', async () => {
    const extra = Array.from({ length: 98 }, (_, index) => `X-H${String(index)}: v\r\n`).join('');
    const response = await rawRequest(gateway.port, `GET /api/trips HTTP/1.1\r\nHost: x\r\n${extra}Connection: close\r\n\r\n`);
    expect(response).toMatch(/^HTTP\/1\.1 200/);
  });
});
