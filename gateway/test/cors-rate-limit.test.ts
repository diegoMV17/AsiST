import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeUpstream, legacyRoutes, startGateway, testConfig, type TestGateway } from './support.js';

let upstream: FakeUpstream;
let gateway: TestGateway;

beforeEach(async () => {
  upstream = new FakeUpstream();
  await upstream.start();
  gateway = await startGateway(
    testConfig({ routes: legacyRoutes(upstream.url), rateLimit: { globalPerMinute: 20, credentialsPerMinute: 5 } }),
  );
});

afterEach(async () => {
  await gateway.stop();
  await upstream.stop();
});

function preflight(origin: string) {
  return request(gateway.server)
    .options('/api/trips')
    .set('origin', origin)
    .set('access-control-request-method', 'POST')
    .set('access-control-request-headers', 'content-type,authorization');
}

describe('CORS con lista blanca (GWR-12)', () => {
  it('responde el preflight de un origen permitido sin credenciales', async () => {
    const response = await preflight('https://app.asist.test');
    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe('https://app.asist.test');
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    expect(response.headers['access-control-max-age']).toBe('600');
    expect(response.headers['access-control-allow-methods']).toBe('GET,POST,PUT,PATCH,DELETE');
    expect(upstream.received).toHaveLength(0);
  });

  it.each(['https://evil.example', 'null', 'https://app.asist.test.evil.example'])(
    'A11: el preflight desde %s no recibe Access-Control-Allow-Origin',
    async (origin) => {
      const response = await preflight(origin);
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
      expect(upstream.received).toHaveLength(0);
    },
  );

  it('la app nativa (sin Origin) no recibe cabeceras CORS', async () => {
    const response = await request(gateway.server).get('/api/trips');
    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('nunca responde con comodín aunque el destino lo envíe', async () => {
    upstream.handler = (_request, response) => {
      response.setHeader('access-control-allow-origin', '*');
      response.end('{}');
    };
    const response = await request(gateway.server).get('/api/trips').set('origin', 'https://evil.example');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('rate limit por IP (GWR-10)', () => {
  it('A6: el sexto login responde 429 aunque cambie X-Forwarded-For', async () => {
    const statuses: number[] = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const response = await request(gateway.server)
        .post('/api/users/login')
        .set('x-forwarded-for', `10.0.0.${String(attempt)}`)
        .set('content-type', 'application/json')
        .send('{}');
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(upstream.received).toHaveLength(5);
  });

  it('el 429 es Problem Details con Retry-After y RateLimit-*', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(gateway.server).post('/api/users/register').set('content-type', 'application/json').send('{}');
    }
    const response = await request(gateway.server).post('/api/users/register').set('content-type', 'application/json').send('{}');
    expect(response.status).toBe(429);
    expect(response.headers['content-type']).toBe('application/problem+json');
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(response.headers['ratelimit-limit']).toBe('5');
    expect(response.headers['ratelimit-remaining']).toBe('0');
  });

  it('el límite de credenciales no afecta otras rutas', async () => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await request(gateway.server).post('/api/users/login').set('content-type', 'application/json').send('{}');
    }
    const response = await request(gateway.server).get('/api/users/1');
    expect(response.status).toBe(200);
  });

  it('aplica el límite global a todas las rutas', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 21; attempt += 1) {
      statuses.push((await request(gateway.server).get('/api/trips')).status);
    }
    expect(statuses.slice(0, 20).every((status) => status === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it('/health no consume el límite global', async () => {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      expect((await request(gateway.server).get('/health')).status).toBe(200);
    }
    expect((await request(gateway.server).get('/api/trips')).status).toBe(200);
  });
});

describe('trust proxy con saltos exactos (GWR-10, LC7)', () => {
  it('con un salto de confianza toma la IP que agrega el balanceador', async () => {
    await gateway.stop();
    gateway = await startGateway(testConfig({ routes: legacyRoutes(upstream.url), trustProxyHops: 1 }));
    await request(gateway.server).get('/api/trips').set('x-forwarded-for', '6.6.6.6, 203.0.113.7');
    expect(upstream.received[0]?.headers['x-forwarded-for']).toBe('203.0.113.7');
  });

  it('HSTS solo si se habilita', async () => {
    await gateway.stop();
    gateway = await startGateway(testConfig({ routes: legacyRoutes(upstream.url), hstsEnabled: true }));
    const response = await request(gateway.server).get('/health');
    expect(response.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
  });
});
