# Entorno local con Docker (F1-T03)

`infra/docker-compose.yml` levanta en tu equipo todo lo que el proyecto necesita hoy:

| Servicio | Imagen | Puerto en tu equipo | Para qué |
| --- | --- | --- | --- |
| `mongo` | `mongo:8.0.38` | `127.0.0.1:27017` | Base de datos. Un usuario propio por servicio. |
| `rabbitmq` | `rabbitmq:4.1.8-management-alpine` | `127.0.0.1:5672`, consola en `127.0.0.1:15672` | Bus de eventos (aún nadie lo usa; lo estrenan los servicios nuevos). |
| `legacy-servidor` | se construye desde `legacy/servidor/Dockerfile` | `8080` en todas las interfaces | API actual, mientras se migra (strangler fig). |

Las imágenes van fijadas por versión y digest. Mongo y RabbitMQ solo escuchan en `127.0.0.1`; desde fuera de tu equipo no se alcanzan.

## Primer arranque

Necesitas Docker Desktop (o Docker Engine con el plugin `compose`). Desde la raíz del repositorio:

```bash
cp infra/.env.example infra/.env
# Rellena cada valor vacío de infra/.env con un valor aleatorio, por ejemplo: openssl rand -base64 32
docker compose -f infra/docker-compose.yml up --build
```

Si falta una variable obligatoria, `docker compose` se detiene y dice cuál. Cuando los tres servicios marcan `healthy`, la API responde en `http://localhost:8080/api/...`.

Comandos útiles:

```bash
docker compose -f infra/docker-compose.yml ps        # estado y salud
docker compose -f infra/docker-compose.yml logs -f legacy-servidor
docker compose -f infra/docker-compose.yml down      # apaga y conserva los datos
```

`docker compose ... down -v` borra también los volúmenes (datos de Mongo y RabbitMQ). Úsalo solo si quieres empezar de cero, por ejemplo después de cambiar las credenciales de `infra/.env`: los usuarios de Mongo se crean **una sola vez**, cuando el volumen está vacío.

## Probar desde el celular

El celular debe estar en la misma red wifi que el equipo. Busca la IP local del equipo (`ipconfig` en Windows) y apunta la app a `http://<esa IP>:8080`. Si no conecta, revisa que el firewall de Windows permita el puerto 8080 en redes privadas.

## Seguridad del entorno

- `infra/.env` no se versiona; `infra/.env.example` no lleva valores reales. Usa credenciales distintas de las de Atlas o de cualquier otro entorno.
- Mongo crea un usuario por servicio con `readWrite` solo sobre su base (`infra/mongo/init/01-create-users.js`). El usuario raíz solo sirve para el arranque del contenedor.
- RabbitMQ no usa `guest`: el usuario lo defines tú y trabaja en el vhost `asist`.
- El contenedor del legacy corre como usuario `node` (no root), con sistema de archivos de solo lectura, sin capacidades de Linux y con `no-new-privileges`.

## Cómo se suma cada pieza nueva

El compose está pensado para crecer sin reescribirse:

- **Gateway (F1-T04):** se agrega como servicio en la red `backend`, con su propio Dockerfile, y es el único que publica un puerto hacia la red local. En ese mismo cambio se quita el mapeo `8080` de `legacy-servidor`, que queda accesible solo dentro de la red `backend` (`http://legacy-servidor:8080`), y la app pasa a apuntar al gateway.
- **auth, core y chat:** cada servicio suma su servicio al compose y su entrada en `infra/mongo/init/01-create-users.js` (base `asist_auth`, `asist_core` o `asist_chat`, con su usuario). Con un volumen ya creado, el script no vuelve a correr: hay que crear el usuario a mano o recrear el volumen.
- Para RabbitMQ, cada servicio tendrá su usuario con permisos solo sobre sus colas y el exchange `asist.events`; el usuario de `infra/.env` queda como administrador local.
- Los servicios nuevos reutilizan el bloque `x-hardening` del compose.
