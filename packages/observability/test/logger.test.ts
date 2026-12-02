import { describe, expect, it } from 'vitest';
import { runWithCorrelationId } from '../src/correlation.js';
import { createLogger } from '../src/logger.js';
import { REDACTED } from '../src/redaction.js';
import { MemoryDestination } from './support.js';

function buildLogger() {
  const destination = new MemoryDestination();
  const logger = createLogger({ service: 'auth-service', level: 'debug', destination });
  return { logger, destination };
}

describe('createLogger', () => {
  it('escribe JSON con servicio, nivel como texto y hora ISO', () => {
    const { logger, destination } = buildLogger();
    logger.info('arrancó');

    expect(destination.last).toMatchObject({ service: 'auth-service', level: 'info', msg: 'arrancó' });
    expect(new Date(String(destination.last['time'])).toISOString()).toBe(destination.last['time']);
  });

  it('agrega el id de correlación del contexto', () => {
    const { logger, destination } = buildLogger();
    runWithCorrelationId('corr-9', () => {
      logger.info('dentro');
    });
    logger.info('fuera');

    expect(destination.lines[0]).toMatchObject({ correlationId: 'corr-9' });
    expect(destination.lines[1]).not.toHaveProperty('correlationId');
  });

  it('redacta authorization, password, contraseña, token y cedula', () => {
    const { logger, destination } = buildLogger();
    logger.info(
      {
        req: { headers: { authorization: 'Bearer secreto' } },
        body: { password: 'p1', contraseña: 'p2', cedula: '1049', correo: 'a@usantoto.edu.co' },
        token: 't',
      },
      'login',
    );

    const serialized = JSON.stringify(destination.last);
    for (const secret of ['Bearer secreto', 'p1', 'p2', '1049', '"t"']) {
      expect(serialized).not.toContain(secret);
    }
    expect(destination.last).toMatchObject({
      req: { headers: { authorization: REDACTED } },
      body: { password: REDACTED, contraseña: REDACTED, cedula: REDACTED, correo: 'a@usantoto.edu.co' },
      token: REDACTED,
    });
  });

  it('redacta también en loggers hijos', () => {
    const { logger, destination } = buildLogger();
    logger.child({ module: 'login' }).warn({ accessToken: 'abc' }, 'fallo');

    expect(destination.last).toMatchObject({ module: 'login', accessToken: REDACTED });
  });

  it('serializa errores con tipo, mensaje y stack', () => {
    const { logger, destination } = buildLogger();
    logger.error({ err: new TypeError('boom') }, 'falló');

    expect(destination.last['err']).toMatchObject({ type: 'TypeError', message: 'boom' });
    expect(JSON.stringify(destination.last['err'])).toContain('stack');
  });

  it('respeta el nivel configurado', () => {
    const destination = new MemoryDestination();
    const logger = createLogger({ service: 'core-service', level: 'warn', destination });
    logger.info('ignorado');
    logger.warn('visible');

    expect(destination.lines).toHaveLength(1);
  });

  it('usa info por defecto', () => {
    expect(createLogger({ service: 'chat-service', destination: new MemoryDestination() }).level).toBe('info');
  });
});
