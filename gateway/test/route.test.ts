import { describe, expect, it } from 'vitest';
import { allowsMethod, findRoute, matchesPrefix, prefixesOverlap } from '../src/domain/route.js';
import { hasUnsafePath, isOriginForm } from '../src/domain/path-safety.js';
import { testRoute } from './support.js';

describe('matchesPrefix (GWR-03)', () => {
  it.each(['/api/users', '/api/users/', '/api/users/1/vehicles'])('casa %s con /api/users', (path) => {
    expect(matchesPrefix(path, '/api/users')).toBe(true);
  });

  it.each(['/api/usersx', '/API/users', '/api/user', '/api', '/api/vehicles'])('no casa %s con /api/users', (path) => {
    expect(matchesPrefix(path, '/api/users')).toBe(false);
  });
});

describe('findRoute', () => {
  const target = new URL('http://legacy:8080');
  const routes = [testRoute('/api/users', target), testRoute('/api/trips', target)];

  it('devuelve la ruta que casa', () => {
    expect(findRoute(routes, '/api/trips/7')?.prefix).toBe('/api/trips');
  });

  it('devuelve undefined si ninguna casa', () => {
    expect(findRoute(routes, '/api/messages/1')).toBeUndefined();
  });
});

describe('allowsMethod', () => {
  const route = testRoute('/api/trips', new URL('http://legacy:8080'), { methods: new Set(['GET', 'POST']) });

  it.each(['GET', 'HEAD', 'POST'])('permite %s', (method) => {
    expect(allowsMethod(route, method)).toBe(true);
  });

  it.each(['PUT', 'DELETE', 'TRACE', 'OPTIONS'])('rechaza %s', (method) => {
    expect(allowsMethod(route, method)).toBe(false);
  });
});

describe('prefixesOverlap', () => {
  it('detecta un prefijo dentro de otro', () => {
    expect(prefixesOverlap('/api/users', '/api/users/admin')).toBe(true);
    expect(prefixesOverlap('/api/users/admin', '/api/users')).toBe(true);
  });

  it('no confunde prefijos parecidos', () => {
    expect(prefixesOverlap('/api/users', '/api/usersx')).toBe(false);
  });
});

describe('seguridad de la ruta (GWR-03, GWR-15)', () => {
  it.each(['/api/users/..%2f..%2fhealth', '/api//users', '/api/users/%2e%2e/x', '/api/users/%2E%2E', '/api/a%5cb', '/api/a\\b', '/api/../x'])(
    'marca %s como insegura',
    (url) => {
      expect(hasUnsafePath(url)).toBe(true);
    },
  );

  it.each(['/api/users/1', '/api/trips/status/available?q=a//b', '/api/users?next=..'])('acepta %s', (url) => {
    expect(hasUnsafePath(url)).toBe(false);
  });

  it('distingue forma de origen y forma absoluta', () => {
    expect(isOriginForm('/api/trips')).toBe(true);
    expect(isOriginForm('http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isOriginForm('*')).toBe(false);
  });
});
