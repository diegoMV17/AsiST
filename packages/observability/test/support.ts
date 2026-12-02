import { Writable } from 'node:stream';

/** Destino en memoria para leer las líneas JSON que escribe el logger. */
export class MemoryDestination extends Writable {
  readonly lines: Record<string, unknown>[] = [];

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void): void {
    this.lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
    callback();
  }

  get last(): Record<string, unknown> {
    const line = this.lines.at(-1);
    if (line === undefined) throw new Error('No se escribió ninguna línea de log');
    return line;
  }
}
