import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  CORRELATION_ID_HEADER,
  correlationIdMiddleware,
  getCorrelationId,
  isValidCorrelationId,
  runWithCorrelationId,
} from '../src/correlation.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function buildApp() {
  const app = express();
  app.use(correlationIdMiddleware());
  app.get('/id', async (_req, res) => {
    await new Promise((resolve) => setImmediate(resolve));
    res.json({ correlationId: getCorrelationId() });
  });
  return app;
}

describe('isValidCorrelationId', () => {
  it.each(['abc-123', 'gw:1700000000.42', 'a'.repeat(128)])('acepta "%s"', (value) => {
    expect(isValidCorrelationId(value)).toBe(true);
  });

  it.each(['', 'a'.repeat(129), 'abc\nfalso log', 'a b', '<script>', undefined, 42, ['a']])(
    'rechaza %j',
    (value) => {
      expect(isValidCorrelationId(value)).toBe(false);
    },
  );
});

describe('runWithCorrelationId', () => {
  it('expone el id solo dentro del contexto', async () => {
    expect(getCorrelationId()).toBeUndefined();
    const inside = await runWithCorrelationId('ctx-1', async () => {
      await Promise.resolve();
      return getCorrelationId();
    });
    expect(inside).toBe('ctx-1');
    expect(getCorrelationId()).toBeUndefined();
  });
});

describe('correlationIdMiddleware', () => {
  it('reutiliza un id entrante válido y lo devuelve en la respuesta', async () => {
    const response = await request(buildApp()).get('/id').set(CORRELATION_ID_HEADER, 'gw-123');

    expect(response.headers[CORRELATION_ID_HEADER]).toBe('gw-123');
    expect(response.body).toEqual({ correlationId: 'gw-123' });
  });

  it('genera un UUID si no llega id', async () => {
    const response = await request(buildApp()).get('/id');

    const header = response.headers[CORRELATION_ID_HEADER];
    expect(header).toMatch(UUID_PATTERN);
    expect(response.body).toEqual({ correlationId: header });
  });

  it('descarta un id entrante inválido y genera uno nuevo', async () => {
    const response = await request(buildApp()).get('/id').set(CORRELATION_ID_HEADER, 'x'.repeat(200));

    expect(response.headers[CORRELATION_ID_HEADER]).toMatch(UUID_PATTERN);
  });

  it('aísla el id entre peticiones concurrentes', async () => {
    const app = buildApp();
    const ids = Array.from({ length: 10 }, (_, index) => `req-${String(index)}`);

    const responses = await Promise.all(ids.map((id) => request(app).get('/id').set(CORRELATION_ID_HEADER, id)));

    expect(responses.map((response) => (response.body as { correlationId: string }).correlationId)).toEqual(ids);
  });
});
