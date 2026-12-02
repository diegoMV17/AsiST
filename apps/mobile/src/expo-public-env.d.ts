// Tipos de las variables EXPO_PUBLIC_*. Se declaran para poder leerlas con punto
// (process.env.EXPO_PUBLIC_API_URL): Expo no incrusta el acceso con corchetes.
declare namespace NodeJS {
  interface ProcessEnv {
    readonly EXPO_PUBLIC_API_URL?: string;
  }
}
