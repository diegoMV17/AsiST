import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeUpstream, legacyRoutes, startGateway, testConfig, type TestGateway } from './support.js';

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

function accessLines() {
  return gateway.logs.lines.filter((line) => line['msg'] === 'acceso');
}

describe('log de acceso (GWR-17)', () => {
  it('registra prefijo, estado y latencia sin token, query ni body', async () => {
    const response = await request(gateway.server)
      .post('/api/users/login?token=secreto-query')
      .set('authorization', 'Bearer secreto-header')
      .set('content-type', 'application/json')
      .send({ correo: 'a@usantoto.edu.co', contraseña: 'secreto-body' });
    expect(response.status).toBe(200);
    const [line] = accessLines();
    expect(line).toMatchObject({
      method: 'POST',
      route: '/api/users',
      status: 200,
      ip: '127.0.0.1',
      correlationId: response.headers['x-correlation-id'],
    });
    expect(typeof line?.['durationMs']).toBe('number');
    expect(gateway.logs.raw).not.toContain('secreto');
    expect(gateway.logs.raw).not.toContain('/api/users/login');
  });

  it('registra los rechazos con su motivo', async () => {
    await request(gateway.server).get('/api/messages/1');
    await request(gateway.server).post('/api/trips').set('content-type', 'text/plain').send('x');
    expect(accessLines().map((line) => [line['status'], line['rejectReason'], line['route']])).toEqual([
      [404, 'ruta-desconocida', 'sin-ruta'],
      [415, 'tipo-de-contenido', 'sin-ruta'],
    ]);
  });

  it('deja el detalle de un destino caído solo en el log interno', async () => {
    await upstream.stop();
    await request(gateway.server).get('/api/trips');
    expect(gateway.logs.raw).toContain('ECONNREFUSED');
  });
});
