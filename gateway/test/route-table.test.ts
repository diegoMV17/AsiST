import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InvalidConfigError } from '../src/infrastructure/config/invalid-config-error.js';
import { parseRouteTable, readRouteTableFile } from '../src/infrastructure/config/route-table.js';
import { FakeUpstream, startGateway, testConfig, type TestGateway } from './support.js';

const ENV = { LEGACY_URL: 'http://legacy:8080', CORE_URL: 'http://core:3002' };

function table(overrides: { services?: unknown; routes?: unknown[] } = {}) {
  return {
    services: overrides.services ?? { legacy: 'LEGACY_URL', core: 'CORE_URL' },
    routes: overrides.routes ?? [
      { prefix: '/api/users', service: 'legacy', methods: ['GET', 'POST'], auth: 'public', websocket: false },
    ],
  };
}

function route(extra: Record<string, unknown>) {
  return { prefix: '/api/trips', service: 'legacy', methods: ['GET'], auth: 'public', websocket: false, ...extra };
}

function issuesFor(document: unknown, env: NodeJS.ProcessEnv = ENV): readonly string[] {
  try {
    parseRouteTable(document, env);
  } catch (error) {
    if (error instanceof InvalidConfigError) return error.issues;
    throw error;
  }
  throw new Error('Se esperaba InvalidConfigError');
}

describe('parseRouteTable (GWR-14)', () => {
  it('resuelve el destino por nombre de servicio desde su variable de entorno', () => {
    const [parsed] = parseRouteTable(table(), ENV);
    expect(parsed?.target.href).toBe('http://legacy:8080/');
    expect([...(parsed?.methods ?? [])]).toEqual(['GET', 'POST']);
  });

  it.each([
    ['URL con credenciales', { LEGACY_URL: 'http://user:secreto@legacy:8080' }],
    ['URL con ruta', { LEGACY_URL: 'http://legacy:8080/api' }],
    ['URL con query', { LEGACY_URL: 'http://legacy:8080/?a=1' }],
    ['URL con fragmento', { LEGACY_URL: 'http://legacy:8080/#x' }],
    ['protocolo file', { LEGACY_URL: 'file:///etc/passwd' }],
    ['variable ausente', { LEGACY_URL: undefined }],
  ])('falla cerrado con %s', (_case, env) => {
    expect(issuesFor(table(), { ...ENV, ...env })[0]).toMatch(/^LEGACY_URL: /);
  });

  it('los errores no incluyen el valor de la URL (puede traer credenciales)', () => {
    expect(issuesFor(table(), { LEGACY_URL: 'http://user:secreto@legacy:8080' }).join()).not.toContain('secreto');
  });

  it('rechaza un prefijo duplicado', () => {
    expect(issuesFor(table({ routes: [route({}), route({})] })).join()).toMatch(/se solapan/);
  });

  it('rechaza prefijos que se solapan', () => {
    const routes = [route({ prefix: '/api/users' }), route({ prefix: '/api/users/admin' })];
    expect(issuesFor(table({ routes })).join()).toMatch(/se solapan/);
  });

  it('rechaza un servicio que no está en services', () => {
    expect(issuesFor(table({ routes: [route({ service: 'chat' })] })).join()).toMatch(/servicio chat/);
  });

  it('no confunde un servicio con propiedades heredadas de Object', () => {
    expect(issuesFor(table({ routes: [route({ service: 'constructor' })] })).join()).toMatch(/servicio constructor/);
  });

  it.each([
    ['prefijo fuera de /api', route({ prefix: '/internal' })],
    ['prefijo con mayúsculas', route({ prefix: '/api/Users' })],
    ['prefijo con barra final', route({ prefix: '/api/users/' })],
    ['prefijo con ..', route({ prefix: '/api/../x' })],
    ['método no permitido', route({ methods: ['TRACE'] })],
    ['sin métodos', route({ methods: [] })],
    ['métodos repetidos', route({ methods: ['GET', 'GET'] })],
    ['auth required antes de F2-T07', route({ auth: 'required' })],
    ['campo desconocido', route({ rewrite: '/x' })],
    ['router dinámico', route({ router: 'http://evil' })],
  ])('rechaza %s', (_case, invalidRoute) => {
    expect(() => parseRouteTable(table({ routes: [invalidRoute] }), ENV)).toThrow(InvalidConfigError);
  });

  it.each([
    ['tabla vacía', { services: { legacy: 'LEGACY_URL' }, routes: [] }],
    ['campo desconocido en la raíz', { ...table(), extra: true }],
    ['variable de entorno con nombre libre', table({ services: { legacy: 'PATH' } })],
    ['documento que no es objeto', 'rutas'],
  ])('rechaza %s', (_case, document) => {
    expect(() => parseRouteTable(document, ENV)).toThrow(InvalidConfigError);
  });

  it('acepta /socket.io como prefijo (lo usará chat-service)', () => {
    const [parsed] = parseRouteTable(table({ routes: [route({ prefix: '/socket.io', websocket: true })] }), ENV);
    expect(parsed?.websocket).toBe(true);
  });
});

describe('readRouteTableFile', () => {
  const directory = mkdtempSync(join(tmpdir(), 'asist-routes-'));

  it('falla cerrado si el archivo no existe', () => {
    expect(() => readRouteTableFile(join(directory, 'no-existe.json'))).toThrow(InvalidConfigError);
  });

  it('falla cerrado si el JSON está mal formado', () => {
    const file = join(directory, 'roto.json');
    writeFileSync(file, '{ "routes": [');
    expect(() => readRouteTableFile(file)).toThrow(InvalidConfigError);
  });
});

describe('cambiar un destino solo por configuración (criterio de F1-T05)', () => {
  let legacy: FakeUpstream;
  let core: FakeUpstream;
  let gateway: TestGateway | undefined;

  beforeEach(async () => {
    legacy = new FakeUpstream();
    core = new FakeUpstream();
    await Promise.all([legacy.start(), core.start()]);
  });

  afterEach(async () => {
    await gateway?.stop();
    await Promise.all([legacy.stop(), core.stop()]);
  });

  function tripsTo(service: string) {
    return table({ routes: [route({ prefix: '/api/trips', service, methods: ['GET', 'POST'] })] });
  }

  async function startWith(document: unknown) {
    const env = { LEGACY_URL: legacy.url.origin, CORE_URL: core.url.origin };
    gateway = await startGateway(testConfig({ routes: parseRouteTable(document, env) }));
    return gateway;
  }

  it('el mismo código envía /api/trips al legado o a core-service según routes.json', async () => {
    const first = await startWith(tripsTo('legacy'));
    await request(first.server).get('/api/trips/1');
    expect(legacy.received.map((received) => received.url)).toEqual(['/api/trips/1']);
    expect(core.received).toHaveLength(0);
    await first.stop();

    const second = await startWith(tripsTo('core'));
    await request(second.server).get('/api/trips/1');
    expect(core.received.map((received) => received.url)).toEqual(['/api/trips/1']);
    expect(legacy.received).toHaveLength(1);
  });

  it('cambiar solo la variable de entorno del servicio también cambia el destino', async () => {
    const document = tripsTo('legacy');
    gateway = await startGateway(testConfig({ routes: parseRouteTable(document, { LEGACY_URL: core.url.origin, CORE_URL: core.url.origin }) }));
    await request(gateway.server).get('/api/trips');
    expect(core.received).toHaveLength(1);
    expect(legacy.received).toHaveLength(0);
  });
});
