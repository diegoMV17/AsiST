import { describe, expect, it } from 'vitest';
import { CIRCULAR, REDACTED, TRUNCATED, isSensitiveKey, redactSensitiveFields } from '../src/redaction.js';

describe('isSensitiveKey', () => {
  it.each([
    'authorization',
    'Authorization',
    'password',
    'newPassword',
    'contraseña',
    'Contrasena',
    'token',
    'accessToken',
    'refresh_token',
    'cedula',
    'cédula',
    'cookie',
    'set-cookie',
  ])('marca "%s" como sensible', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each(['correo', 'nombre', 'status', 'tripId'])('no marca "%s"', (key) => {
    expect(isSensitiveKey(key)).toBe(false);
  });
});

describe('redactSensitiveFields', () => {
  it('redacta campos sensibles a cualquier profundidad, incluidos arreglos', () => {
    const input = {
      req: { headers: { authorization: 'Bearer abc', 'user-agent': 'jest' } },
      body: { correo: 'a@usantoto.edu.co', contraseña: 'secreta', perfil: { cedula: '123' } },
      sesiones: [{ refreshToken: 'r1', dispositivo: 'android' }],
    };

    expect(redactSensitiveFields(input)).toEqual({
      req: { headers: { authorization: REDACTED, 'user-agent': 'jest' } },
      body: { correo: 'a@usantoto.edu.co', contraseña: REDACTED, perfil: { cedula: REDACTED } },
      sesiones: [{ refreshToken: REDACTED, dispositivo: 'android' }],
    });
  });

  it('no modifica el objeto original', () => {
    const input = { password: 'x' };
    redactSensitiveFields(input);
    expect(input.password).toBe('x');
  });

  it('redacta el valor completo aunque sea un objeto', () => {
    expect(redactSensitiveFields({ token: { value: 'x' } })).toEqual({ token: REDACTED });
  });

  it('marca referencias circulares sin fallar', () => {
    const input: Record<string, unknown> = { name: 'loop' };
    input['self'] = input;
    expect(redactSensitiveFields(input)).toEqual({ name: 'loop', self: CIRCULAR });
  });

  it('repite un objeto compartido que no es circular', () => {
    const shared = { password: 'x' };
    expect(redactSensitiveFields({ a: shared, b: shared })).toEqual({
      a: { password: REDACTED },
      b: { password: REDACTED },
    });
  });

  it('corta estructuras demasiado profundas', () => {
    let deep: Record<string, unknown> = { password: 'x' };
    for (let level = 0; level < 20; level += 1) deep = { child: deep };
    expect(JSON.stringify(redactSensitiveFields(deep))).toContain(TRUNCATED);
  });

  it('deja intactos fechas, buffers y errores', () => {
    const date = new Date(0);
    const buffer = Buffer.from('a');
    const error = new Error('boom');
    const result = redactSensitiveFields({ date, buffer, error });
    expect(result['date']).toBe(date);
    expect(result['buffer']).toBe(buffer);
    expect(result['error']).toBe(error);
  });
});
