import express, { type ErrorRequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CORRELATION_ID_HEADER, correlationIdMiddleware } from '../src/correlation.js';
import { type ErrorMapper, problemDetailsHandler } from '../src/error-handler.js';
import { createLogger } from '../src/logger.js';
import { HttpProblem, PROBLEM_JSON_CONTENT_TYPE } from '../src/problem-details.js';
import { MemoryDestination } from './support.js';

class SeatsExhaustedError extends Error {}

const seatsMapper: ErrorMapper = (error) =>
  error instanceof SeatsExhaustedError
    ? new HttpProblem({
        status: 409,
        type: 'https://asist.example/problems/seats-exhausted',
        title: 'Sin cupos disponibles',
        detail: 'El viaje ya no tiene cupos.',
      })
    : undefined;

function buildApp() {
  const destination = new MemoryDestination();
  const logger = createLogger({ service: 'core-service', destination });
  const app = express();
  app.use(correlationIdMiddleware());
  app.use(express.json({ limit: '100b' }));
  app.post('/echo', (_req, res) => {
    res.status(204).end();
  });
  app.get('/problem', () => {
    throw new HttpProblem({ status: 404, detail: 'El viaje no existe.', extensions: { tripId: 't-1' } });
  });
  app.get('/domain', () => {
    throw new SeatsExhaustedError('cupos internos=0 en doc 65f...');
  });
  app.get('/crash', () => {
    throw new Error('MongoServerError: connection to mongodb://user:pass@host refused');
  });
  app.get('/partial', (_req, res, next) => {
    res.status(200).write('parcial');
    next(new Error('tarde'));
  });
  app.use(problemDetailsHandler({ logger, mappers: [seatsMapper] }) as ErrorRequestHandler);
  return { app, destination };
}

describe('HttpProblem', () => {
  it('usa about:blank y el título estándar por defecto', () => {
    expect(new HttpProblem({ status: 404 }).toProblemDetails()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
    });
  });

  it('convierte un estado fuera de rango en 500', () => {
    expect(new HttpProblem({ status: 302 }).status).toBe(500);
  });

  it('no deja que una extensión pise los miembros estándar', () => {
    const problem = new HttpProblem({ status: 400, extensions: { status: 200, type: 'x' } });
    expect(problem.toProblemDetails()).toMatchObject({ status: 400, type: 'about:blank' });
  });
});

describe('problemDetailsHandler', () => {
  it('responde un HttpProblem como application/problem+json con instance y correlationId', async () => {
    const { app } = buildApp();
    const response = await request(app).get('/problem?token=abc').set(CORRELATION_ID_HEADER, 'corr-1');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toContain(PROBLEM_JSON_CONTENT_TYPE);
    expect(JSON.parse(response.text)).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'El viaje no existe.',
      instance: '/problem',
      tripId: 't-1',
      correlationId: 'corr-1',
    });
  });

  it('traduce errores de dominio con los mappers del servicio sin filtrar el mensaje interno', async () => {
    const { app, destination } = buildApp();
    const response = await request(app).get('/domain');

    expect(response.status).toBe(409);
    expect(response.text).not.toContain('65f');
    expect(JSON.parse(response.text)).toMatchObject({ title: 'Sin cupos disponibles', detail: 'El viaje ya no tiene cupos.' });
    expect(destination.last).toMatchObject({ level: 'warn', status: 409 });
  });

  it('oculta los detalles de un error inesperado y lo registra completo', async () => {
    const { app, destination } = buildApp();
    const response = await request(app).get('/crash').set(CORRELATION_ID_HEADER, 'corr-2');

    expect(response.status).toBe(500);
    expect(response.text).not.toMatch(/mongo|stack|pass/i);
    expect(JSON.parse(response.text)).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      instance: '/crash',
      correlationId: 'corr-2',
    });
    expect(destination.last).toMatchObject({ level: 'error', correlationId: 'corr-2', status: 500 });
    expect(JSON.stringify(destination.last['err'])).toContain('MongoServerError');
  });

  it('traduce el 413 de express.json sin exponer su mensaje', async () => {
    const { app } = buildApp();
    const response = await request(app).post('/echo').send({ texto: 'x'.repeat(500) });

    expect(response.status).toBe(413);
    expect(JSON.parse(response.text)).toMatchObject({ title: 'Payload Too Large', status: 413 });
  });

  it('traduce un JSON mal formado a 400', async () => {
    const { app } = buildApp();
    const response = await request(app).post('/echo').set('content-type', 'application/json').send('{malo');

    expect(response.status).toBe(400);
    expect(response.text).not.toContain('Unexpected');
  });

  it('delega a Express si la respuesta ya empezó', async () => {
    const { app } = buildApp();
    const outcome = await request(app)
      .get('/partial')
      .then(
        (response) => response.status,
        () => 'conexión cortada',
      );

    expect(outcome).toBe('conexión cortada');
  });

  it('funciona sin id de correlación ni mappers', async () => {
    const destination = new MemoryDestination();
    const app = express();
    app.get('/x', () => {
      throw new Error('sin contexto');
    });
    app.use(problemDetailsHandler({ logger: createLogger({ service: 's', destination }) }) as ErrorRequestHandler);

    const response = await request(app).get('/x');

    expect(response.status).toBe(500);
    expect(response.headers).not.toHaveProperty(CORRELATION_ID_HEADER);
    expect(JSON.parse(response.text)).not.toHaveProperty('correlationId');
  });
});
