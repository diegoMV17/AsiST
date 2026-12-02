import { z } from 'zod';

/** URL de un servicio interno: solo http(s), sin credenciales, ruta, query ni fragmento (GWR-14). */
export const serviceUrlSchema = z
  .url({ protocol: /^https?$/, error: 'Debe ser una URL http(s)' })
  .transform((value) => new URL(value))
  .refine((url) => url.username === '' && url.password === '', 'La URL no puede llevar credenciales')
  .refine((url) => url.pathname === '/' && url.search === '' && url.hash === '', 'La URL debe ser solo un origen');
