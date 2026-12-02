/** Configuración inválida: el gateway no arranca (falla cerrado, LC8). */
export class InvalidConfigError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Configuración inválida del gateway: ${issues.join('; ')}`);
    this.name = 'InvalidConfigError';
  }
}
