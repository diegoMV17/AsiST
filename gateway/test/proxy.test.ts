import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeUpstream, legacyRoutes, rawRequest, startGateway, testConfig, type TestGateway } from './support.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

describe('reenvío al legado', () => {
  it.each(['/api/users/1', '/api/vehicles', '/api/trips/status/available'])('reenvía %s con su ruta y query', async (path) => {
    const response = await request(gateway.server).get(`${path}?a=1`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(upstream.received[0]?.url).toBe(`${path}?a=1`);
  });

  it('las pantallas de la app funcionan: login con JSON llega intacto y vuelve la respuesta', async () => {
    upstream.handler = (_request, response, body) => {
      response.statusCode = 201;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(body);
    };
    const response = await request(gateway.server)
      .post('/api/users/login')
      .set('content-type', 'application/json')
      .set('authorization', 'Bearer abc')
      .send({ correo: 'a@usantoto.edu.co', contraseña: 'x' });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ correo: 'a@usantoto.edu.co', contraseña: 'x' });
    expect(upstream.received[0]?.headers.authorization).toBe('Bearer abc');
  });

  it('pasa 4xx del destino sin modificar (GWR-19)', async () => {
    upstream.handler = (_request, response) => {
      response.statusCode = 404;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ mensaje: 'Viaje no encontrado' }));
    };
    const response = await request(gateway.server).get('/api/trips/1');
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ mensaje: 'Viaje no encontrado' });
  });

  it('envía el body como flujo sin reinterpretarlo: claves duplicadas llegan idénticas (GWR-05)', async () => {
    const raw = '{"rol":"pasajero","rol":"admin"}';
    await request(gateway.server).post('/api/trips').set('content-type', 'application/json').send(raw);
    expect(upstream.received[0]?.body.toString()).toBe(raw);
  });

  it('acepta body transmitido sin Content-Length dentro del límite', async () => {
    const response = await rawRequest(
      gateway.port,
      'POST /api/trips HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n' +
        '2\r\n{}\r\n0\r\n\r\n',
    );
    expect(response).toMatch(/^HTTP\/1\.1 200/);
    expect(upstream.received[0]?.body.toString()).toBe('{}');
  });
});

describe('cabeceras hacia el destino (GWR-08, GWR-09, GWR-15)', () => {
  it('A5: borra cabeceras de identidad y proxy que manda el cliente', async () => {
    await request(gateway.server)
      .get('/api/users/me')
      .set('x-user-id', 'otro')
      .set('x-user-role', 'admin')
      .set('x-internal-token', 'x')
      .set('forwarded', 'for=1.2.3.4')
      .set('x-real-ip', '1.2.3.4')
      .set('x-forwarded-host', 'evil.example')
      .set('x-forwarded-proto', 'https')
      .set('x-forwarded-for', '1.2.3.4')
      .set('x-original-url', '/admin')
      .set('x-rewrite-url', '/admin')
      .set('x-http-method-override', 'DELETE')
      .set('cookie', 'sid=1')
      .set('proxy-authorization', 'Basic x');
    const headers = upstream.received[0]?.headers ?? {};
    for (const name of ['x-user-id', 'x-user-role', 'x-internal-token', 'forwarded', 'x-real-ip', 'x-forwarded-host']) {
      expect(headers[name]).toBeUndefined();
    }
    for (const name of ['x-original-url', 'x-rewrite-url', 'x-http-method-override', 'cookie', 'proxy-authorization']) {
      expect(headers[name]).toBeUndefined();
    }
    expect(headers['x-forwarded-for']).toBe('127.0.0.1');
    expect(headers['x-forwarded-proto']).toBe('http');
  });

  it('A4: ignora Host del cliente y usa el del destino configurado', async () => {
    await request(gateway.server).get('/api/trips').set('host', 'evil.example');
    expect(upstream.received[0]?.headers.host).toBe(upstream.url.host);
  });

  it('propaga el id de correlación al destino y lo devuelve (GWR-11)', async () => {
    const id = '0b7e4c2a-9d1f-4f7e-8a42-3c5d6e7f8a9b';
    const response = await request(gateway.server).get('/api/trips').set('x-correlation-id', id);
    expect(response.headers['x-correlation-id']).toBe(id);
    expect(upstream.received[0]?.headers['x-correlation-id']).toBe(id);
  });

  it.each(['abc\n{"nivel":"admin"}', 'no-es-uuid', 'a'.repeat(200)])('A14: reemplaza un id inválido %j', async (id) => {
    const response = await rawRequest(
      gateway.port,
      `GET /api/trips HTTP/1.1\r\nHost: x\r\nX-Correlation-Id: ${id.replace('\n', '')}\r\nConnection: close\r\n\r\n`,
    );
    const returned = /x-correlation-id: (.+)\r\n/i.exec(response)?.[1];
    expect(returned).toMatch(UUID_PATTERN);
    expect(upstream.received[0]?.headers['x-correlation-id']).toBe(returned);
  });
});

describe('respuestas hacia el cliente (GWR-07, GWR-18, GWR-19)', () => {
  it('quita cabeceras reveladoras y el CORS del destino, y aplica Helmet', async () => {
    upstream.handler = (_request, response) => {
      response.setHeader('x-powered-by', 'Express');
      response.setHeader('server', 'legacy/1.0');
      response.setHeader('set-cookie', 'sid=1');
      response.setHeader('access-control-allow-origin', '*');
      response.setHeader('content-security-policy', "default-src *");
      response.setHeader('etag', 'W/"1"');
      response.end('{}');
    };
    const response = await request(gateway.server).get('/api/trips');
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['server']).toBeUndefined();
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(response.headers['strict-transport-security']).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['etag']).toBe('W/"1"');
  });

  it('pone Cache-Control: no-store también en los 404 del gateway', async () => {
    const response = await request(gateway.server).get('/api/nada');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('A13: reemplaza el cuerpo de un 500 del destino por Problem Details genérico', async () => {
    upstream.handler = (_request, response) => {
      response.statusCode = 500;
      response.end('Error: boom\n    at /app/legacy/servidor/dist/trips.js:10:5');
    };
    const response = await request(gateway.server).get('/api/trips');
    expect(response.status).toBe(500);
    expect(response.headers['content-type']).toBe('application/problem+json');
    expect(response.text).not.toContain('boom');
    expect(response.text).not.toContain('/app/');
    expect(response.body).toMatchObject({ status: 500, title: 'Internal Server Error' });
  });

  it('conserva el estado 5xx del destino (503)', async () => {
    upstream.handler = (_request, response) => {
      response.statusCode = 503;
      response.end('mantenimiento en mongo://interno');
    };
    const response = await request(gateway.server).get('/api/trips');
    expect(response.status).toBe(503);
    expect(response.text).not.toContain('mongo');
  });

  it('A12: destino apagado → 502 sin ECONNREFUSED ni host', async () => {
    await upstream.stop();
    const response = await request(gateway.server).get('/api/trips');
    expect(response.status).toBe(502);
    expect(response.headers['content-type']).toBe('application/problem+json');
    expect(response.text).not.toContain('ECONNREFUSED');
    expect(response.text).not.toContain('127.0.0.1');
    expect(response.body).toMatchObject({ status: 502, title: 'Bad Gateway' });
    expect(response.body).toHaveProperty('correlationId', response.headers['x-correlation-id']);
  });
});

describe('tiempo de espera del destino (GWR-22)', () => {
  it('responde 504 si el destino no contesta a tiempo', async () => {
    await gateway.stop();
    gateway = await startGateway(
      testConfig({
        routes: legacyRoutes(upstream.url),
        timeouts: { headersMs: 10_000, requestMs: 30_000, keepAliveMs: 5_000, upstreamMs: 200 },
      }),
    );
    upstream.handler = () => undefined;
    const startedAt = Date.now();
    const response = await request(gateway.server).get('/api/trips');
    expect(response.status).toBe(504);
    expect(response.body).toMatchObject({ status: 504, title: 'Gateway Timeout' });
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
