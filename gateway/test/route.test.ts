import { describe, expect, it } from 'vitest';
import { findRoute, matchesPrefix } from '../src/domain/route.js';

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
  const routes = [
    { prefix: '/api/users', target, websocket: false },
    { prefix: '/api/trips', target, websocket: false },
  ];

  it('devuelve la ruta que casa', () => {
    expect(findRoute(routes, '/api/trips/7')?.prefix).toBe('/api/trips');
  });

  it('devuelve undefined si ninguna casa', () => {
    expect(findRoute(routes, '/api/messages/1')).toBeUndefined();
  });
});
