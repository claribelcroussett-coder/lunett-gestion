/**
 * Versiones optimizadas de las fotos para el catálogo y las miniaturas.
 * - El original subido NO se modifica: las versiones se generan aparte y se guardan en caché en el disco de datos.
 * - Se corrige la orientación (EXIF) y se quitan todos los metadatos (ubicación GPS, cámara, fecha).
 * - WebP de buena calidad: mucho más liviano que el original sin pérdida visible.
 */
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

export const VARIANTES = {
  mini: { ancho: 640, calidad: 78 },
  web: { ancho: 1600, calidad: 84 },
} as const;
export type Variante = keyof typeof VARIANTES;

export function esVariante(v: string): v is Variante {
  return v === 'mini' || v === 'web';
}

const enCurso = new Map<string, Promise<string>>();

/** Ruta de la versión optimizada; la genera la primera vez. */
export async function rutaVariante(dirCache: string, documentoId: string, rutaOriginal: string, variante: Variante): Promise<string> {
  const destino = path.join(dirCache, `${documentoId}-${variante}.webp`);
  if (fs.existsSync(destino)) return destino;
  const clave = destino;
  const pendiente = enCurso.get(clave);
  if (pendiente) return pendiente;
  const tarea = (async () => {
    fs.mkdirSync(dirCache, { recursive: true });
    const { ancho, calidad } = VARIANTES[variante];
    const tmp = `${destino}.${process.pid}.${Date.now()}.tmp`;
    await sharp(rutaOriginal, { failOn: 'error' })
      .rotate()
      .resize({ width: ancho, height: ancho, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: calidad, effort: 4 })
      .toFile(tmp);
    fs.renameSync(tmp, destino);
    return destino;
  })().finally(() => enCurso.delete(clave));
  enCurso.set(clave, tarea);
  return tarea;
}

/** Comprueba que el archivo es una imagen que se puede procesar (no solo que tenga la extensión correcta). */
export async function validarImagen(buf: Buffer): Promise<{ ancho: number; alto: number }> {
  const m = await sharp(buf, { failOn: 'error' }).metadata();
  if (!m.width || !m.height) throw new Error('Imagen no válida');
  return { ancho: m.width, alto: m.height };
}

/** Genera de antemano las versiones de una foto recién subida (sin esperar: si falla, se generan al pedirlas). */
export function pregenerar(dirCache: string, documentoId: string, rutaOriginal: string) {
  for (const v of Object.keys(VARIANTES) as Variante[]) rutaVariante(dirCache, documentoId, rutaOriginal, v).catch(() => {});
}
