
# AsiST - Transporte Compartido USTA

**AsiST** es una plataforma de transporte compartido diseñada para estudiantes, docentes y administrativos de la Universidad Santo Tomás. Su propósito es conectar a personas que se dirigen hacia la universidad para que puedan coordinar viajes en conjunto, reduciendo así la contaminación ambiental y fortaleciendo las relaciones dentro de la comunidad universitaria.

---

## Características

- Registro y autenticación de usuarios (estudiantes, docentes, administrativos).
- Publicación y búsqueda de rutas disponibles.
- Sistema de solicitud de cupo y confirmación de viaje.
- Chat entre conductor y pasajeros.
- Visualización de rutas en mapa (próximamente).
- Adaptado para móvil (React Native) y web (Next.js).

---

##  Tecnologías utilizadas

- **Frontend Móvil:** React Native (Expo)
- **Backend:** Node.js 
- **Base de datos:** mongoAtlas
- **Autenticación:** JWT
- **Control de versiones:** Git + GitHub

---

## Estructura del repositorio

Monorepo con [npm workspaces](https://docs.npmjs.com/cli/using-npm/workspaces): un solo `package.json` y un solo `package-lock.json` en la raíz.

```
apps/mobile/        cliente Expo (React Native)
legacy/servidor/    servidor Express heredado; se borra al cerrar la fase 3 de la migración
gateway/            única entrada pública: enruta al legacy y, más adelante, a los servicios
services/           (fases 2 a 4) auth-service, core-service, chat-service
packages/           (fases 1 a 2) contracts, security, observability
docs/               ADR, modelo de amenazas, seguridad
tsconfig.base.json  opciones estrictas de TypeScript que extienden los workspaces
```

## Instalación y ejecución

Requisitos: Node.js 22 y npm 10 o superior.

```bash
git clone https://github.com/diegoMV17/AsiST.git
cd AsiST
npm install          # instala todos los workspaces
npm run build        # compila los workspaces que tienen script build
npm run typecheck    # revisa tipos en todos los workspaces
```

Todo el backend (MongoDB, RabbitMQ, servidor heredado y gateway) con Docker: ver [infra/README.md](infra/README.md). La app habla solo con el gateway ([gateway/README.md](gateway/README.md)).

Servidor heredado suelto (copia `legacy/servidor/example.env` a `legacy/servidor/.env` y completa los valores):

```bash
npm run dev -w @asist/legacy-servidor
```

Cliente móvil:

```bash
npm run start -w @asist/mobile
```
