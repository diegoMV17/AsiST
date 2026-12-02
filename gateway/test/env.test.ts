import { describe, expect, it } from 'vitest';
import { InvalidConfigError, loadConfig } from '../src/infrastructure/config/env.js';

const BASE_ENV = { LEGACY_URL: 'http://legacy-servidor:8080' };

describe('loadConfig', () => {
  it('aplica los valores por defecto del modelo de amenazas', () => {
    const config = loadConfig(BASE_ENV);
    expect(config.port).toBe(8080);
    expect(config.trustProxyHops).toBe(0);
    expect(config.rateLimit).toEqual({ globalPerMinute: 100, credentialsPerMinute: 5 });
    expect(config.allowedOrigins).toEqual([]);
    expect(config.hstsEnabled).toBe(false);
    expect(config.timeouts).toEqual({ headersMs: 10_000, requestMs: 30_000, keepAliveMs: 5_000, upstreamMs: 10_000 });
  });

  it('enruta en la fase 1 solo users, vehicles y trips al legado (GWR-02)', () => {
    const config = loadConfig(BASE_ENV);
    expect(config.routes.map((route) => route.prefix)).toEqual(['/api/users', '/api/vehicles', '/api/trips']);
    expect(config.routes.every((route) => route.target.origin === 'http://legacy-servidor:8080')).toBe(true);
    expect(config.routes.some((route) => route.websocket)).toBe(false);
  });

  it('lee la lista de orígenes y las banderas', () => {
    const config = loadConfig({
      ...BASE_ENV,
      CORS_ALLOWED_ORIGINS: 'https://a.example, http://localhost:8081',
      HSTS_ENABLED: 'true',
      TRUST_PROXY_HOPS: '1',
      LOG_LEVEL: 'warn',
    });
    expect(config.allowedOrigins).toEqual(['https://a.example', 'http://localhost:8081']);
    expect(config.hstsEnabled).toBe(true);
    expect(config.trustProxyHops).toBe(1);
    expect(config.logLevel).toBe('warn');
  });

  it.each([
    ['sin LEGACY_URL', {}],
    ['URL con credenciales', { LEGACY_URL: 'http://user:pass@legacy:8080' }],
    ['URL con ruta', { LEGACY_URL: 'http://legacy:8080/api' }],
    ['URL con query', { LEGACY_URL: 'http://legacy:8080/?a=1' }],
    ['protocolo no http', { LEGACY_URL: 'file:///etc/passwd' }],
    ['origen comodín', { ...BASE_ENV, CORS_ALLOWED_ORIGINS: '*' }],
    ['origen null', { ...BASE_ENV, CORS_ALLOWED_ORIGINS: 'null' }],
    ['origen con ruta', { ...BASE_ENV, CORS_ALLOWED_ORIGINS: 'https://a.example/x' }],
    ['trust proxy true', { ...BASE_ENV, TRUST_PROXY_HOPS: 'true' }],
    ['bandera inválida', { ...BASE_ENV, HSTS_ENABLED: 'yes' }],
  ])('falla cerrado con %s', (_case, env) => {
    expect(() => loadConfig(env)).toThrow(InvalidConfigError);
  });

  it('el error no incluye el valor de la URL (puede traer credenciales)', () => {
    try {
      loadConfig({ LEGACY_URL: 'http://user:secreto@legacy:8080' });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain('secreto');
    }
  });
});
