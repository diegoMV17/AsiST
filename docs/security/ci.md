# Pipeline de CI y puertas de seguridad

Dos workflows corren en cada PR y push a `develop` y `main`:

| Workflow | Job (nombre del check) | Qué verifica | ¿Bloquea? |
| --- | --- | --- | --- |
| `CI` | `Calidad (<carpeta>)` | `npm ci`, lint, tipos (`npm run typecheck`) y pruebas | Sí |
| `CI` | `npm audit (<carpeta>)` | `npm audit` con nivel high, salvo excepciones aceptadas | Sí |
| `Seguridad` | `Gitleaks` | Secretos en todo el historial de git | Sí |
| `Seguridad` | `CodeQL` | SAST de JavaScript/TypeScript (`security-extended`) | Sí, por alertas en Code scanning |
| `Seguridad` | `Trivy` | Configuración insegura (Dockerfile, compose, IaC); vulnerabilidades solo como reporte | Sí (configuración) |
| `Seguridad` | `Revisión de dependencias` | Dependencias nuevas con avisos high/critical en el PR | Sí |

`Seguridad` también corre los lunes a las 06:00 (Bogotá) para detectar avisos nuevos sin cambios en el código.

## Paquetes

El job `Detectar paquetes` busca toda carpeta con `package.json` y `package-lock.json` propios y crea una entrada de la matriz por cada una. Desde F1-T01 el monorepo usa npm workspaces con un solo `package-lock.json` en la raíz, así que la matriz tiene una única entrada (`.`). Los scripts de la raíz (`lint`, `typecheck`, `test`, `build`) ejecutan el mismo script en cada workspace que lo defina, de modo que un servicio nuevo entra al CI sin tocar los workflows.

Cada workspace nuevo (`gateway`, `services/*`, `packages/*`) debe definir `lint`, `typecheck` y `test`. El paso `Verificar scripts obligatorios` lo revisa en cada workspace, porque los scripts de la raíz usan `--if-present` y un workspace sin `lint` o `test` pasaría en silencio. Los workspaces de la variable `LEGACY_PACKAGES` de `ci.yml` (`apps/mobile` y `legacy/servidor`) por ahora solo exigen `typecheck`; `legacy/servidor` se retira al cerrar la fase 3 y `apps/mobile` sale de la lista cuando tenga lint y pruebas.

## Excepciones de `npm audit`

`.github/npm-audit-allowlist.json` guarda los riesgos aceptados por carpeta (con workspaces, la clave es `.`). Cada entrada lleva `id` (GHSA), `package`, `reason` y `expires`. Al vencer, la excepción deja de contar y el check vuelve a fallar. Agregar o extender una excepción requiere aprobación de diego en el PR. El resumen del job muestra qué avisos están aceptados y cuáles excepciones ya no se usan.

## Endurecimiento de los workflows

- Permisos mínimos: `contents: read` por defecto; `security-events: write` solo en los jobs que suben SARIF.
- Acciones fijadas por SHA de commit (Dependabot las actualiza cada semana).
- `persist-credentials: false` en cada checkout y `npm ci --ignore-scripts` para no ejecutar scripts de instalación de terceros.
- Gitleaks se descarga en versión fija y se verifica su SHA-256; `--redact` evita imprimir secretos en el log.

## Pendiente para la fase 1

- Escaneo de imágenes con Trivy cuando existan los Dockerfile de los servicios.
- ZAP baseline contra el gateway levantado con `docker compose` en el CI.
