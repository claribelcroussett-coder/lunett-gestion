import type { Config } from './config.js';
import type { DB } from './db.js';
import type { AlmacenDocumentos } from './servicios/documentos.js';
import type { Cifrador, FirmadorEnlaces } from './servicios/seguridad.js';
import type { Extractor } from './servicios/extraccion.js';

export interface Contexto {
  config: Config;
  db: DB;
  almacen: AlmacenDocumentos;
  cifrador: Cifrador;
  firmador: FirmadorEnlaces;
  extractor: Extractor;
  /** fetch inyectable (pruebas de integraciones sin red). */
  fetch: typeof globalThis.fetch;
  sanear: (t: string) => string;
}

declare module 'fastify' {
  interface FastifyRequest {
    usuario: { id: number; email: string; nombre: string } | null;
  }
}
