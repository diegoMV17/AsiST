import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Las pruebas, el lint y los tipos usan el código fuente del paquete compartido para no
    // depender de compilarlo antes (ver "paths" en tsconfig.json). El build usa dist/.
    alias: {
      '@asist/observability': fileURLToPath(new URL('../packages/observability/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // main.ts solo compone dependencias y abre el puerto; se prueba al levantar el contenedor.
      exclude: ['src/main.ts'],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
