import { describe, expect, it } from 'vitest';
import { InvalidConfigError, loadConfig } from '../src/infrastructure/config/env.js';
import { DEFAULT_ROUTES_FILE, readRouteTableFile } from '../src/infrastructure/config/route-table.js';

const BASE_ENV = { LEGACY_URL: 'http://legacy-servidor:8080' };
const ROUTES = readRouteTableFile(DEFAULT_ROUTES_FILE);

describe('loadConfig', () => {
  it('aplica los valores por defecto del modelo de amenazas', () => {
    const config = loadConfig(BASE_ENV, ROUTES);
    expect(config.port).toBe(8080);
    expect(config.trustProxyHops).toBe(0);
    expect(config.rateLimit).toEqual({ globalPerMinute: 100, credentialsPerMinute: 5 });
    expect(config.allowedOrigins).toEqual([]);
    expect(config.hstsEnabled).toBe(false);
    expect(config.timeouts).toEqual({ headersMs: 10_000, requestMs: 30_000, keepAliveMs: 5_000, upstreamMs: 10_000 });
  });

  it('config/routes.json enruta en la fase 1 solo users, vehicles y trips al legado (GWR-02)', () => {
    const config = loadConfig(BASE_ENV, ROUTES);
    expect(config.routes.map((route) => route.prefix)).toEqual(['/api/users', '/api/vehicles', '/api/trips']);
    expect(config.routes.every((route) => route.service === 'legacy')).toBe(true);
    expect(config.routes.every((route) => route.target.origin === 'http://legacy-servidor:8080')).toBe(true);
    expect(config.routes.some((route) => route.websocket)).toBe(false);
    expect(config.routes.some((route) => ['/api/messages', '/socket.io'].includes(route.prefix))).toBe(false);
  });

  it('lee la lista de orígenes y las banderas', () => {
    const config = loadConfig(
      {
        ...BASE_ENV,
        CORS_ALLOWED_ORIGINS: 'https://a.example, http://localhost:8081',
        HSTS_ENABLED: 'true',
        TRUST_PROXY_HOPS: '1',
        LOG_LEVEL: 'warn',
      },
      ROUTES,
    );
    expect(config.allowedOrigins).toEqual(['https://a.example', 'http://localhost:8081']);
    expect(config.hstsEnabled).toBe(true);
    expect(config.trustProxyHops).toBe(1);
    expect(config.logLevel).toBe('warn');
  });

  it.each([
    ['origen comodín', { CORS_ALLOWED_ORIGINS: '*' }],
    ['origen null', { CORS_ALLOWED_ORIGINS: 'null' }],
    ['origen con ruta', { CORS_ALLOWED_ORIGINS: 'https://a.example/x' }],
    ['trust proxy true', { TRUST_PROXY_HOPS: 'true' }],
    ['bandera inválida', { HSTS_ENABLED: 'yes' }],
  ])('falla cerrado con %s', (_case, env) => {
    expect(() => loadConfig({ ...BASE_ENV, ...env }, ROUTES)).toThrow(InvalidConfigError);
  });
});
