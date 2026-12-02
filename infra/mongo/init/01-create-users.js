// Se ejecuta una sola vez, cuando el volumen de Mongo está vacío (docker-entrypoint-initdb.d).
// Crea un usuario por servicio con privilegio mínimo: readWrite solo sobre su propia base.
// Cada servicio nuevo (auth, core, chat) agrega aquí su entrada en la tarea que lo crea.

const serviceDatabases = [
  {
    database: process.env.LEGACY_DB_NAME,
    user: process.env.LEGACY_DB_USER,
    password: process.env.LEGACY_DB_PASSWORD,
  },
];

for (const { database, user, password } of serviceDatabases) {
  if (!database || !user || !password) {
    throw new Error('Faltan variables de base, usuario o contraseña de un servicio en infra/.env');
  }
  db.getSiblingDB(database).createUser({
    user,
    pwd: password,
    roles: [{ role: 'readWrite', db: database }],
  });
}
