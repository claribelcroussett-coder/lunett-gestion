import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import type { Contexto } from '../contexto.js';
import { usuarioId } from './auth.js';
import { auditar, guardarAjuste, leerAjuste } from '../db.js';
import { ErrorUsuario } from '../servicios/documentos.js';
import { crearRespaldoZip, verificarRespaldoZip } from '../servicios/respaldo.js';

const NOMBRE_AUTOMATICO = /^antes-de-migrar_[A-Za-z0-9_.-]+\.db$/;

function tamanoCarpeta(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t += tamanoCarpeta(p);
    else if (e.isFile()) t += fs.statSync(p).size;
  }
  return t;
}

export function registrarRutasRespaldos(app: FastifyInstance, ctx: Contexto) {
  const dirDatos = ctx.config.dirDatos;
  const dirAutomaticos = path.join(dirDatos, 'respaldos');

  /** Estado: copias automáticas previas a migraciones, último respaldo descargado y espacio usado. */
  app.get('/api/respaldos', async () => {
    const automaticos = fs.existsSync(dirAutomaticos)
      ? fs
          .readdirSync(dirAutomaticos)
          .filter((n) => NOMBRE_AUTOMATICO.test(n))
          .map((n) => {
            const s = fs.statSync(path.join(dirAutomaticos, n));
            return { nombre: n, tamano: s.size, fecha: s.mtime.toISOString(), migracion: n.replace(/^antes-de-migrar_[^_]+_/, '').replace(/\.db$/, '') };
          })
          .sort((a, b) => b.fecha.localeCompare(a.fecha))
      : [];
    const base = ['lunett.db', 'lunett.db-wal'].reduce((t, n) => t + (fs.existsSync(path.join(dirDatos, n)) ? fs.statSync(path.join(dirDatos, n)).size : 0), 0);
    return {
      automaticos,
      ultimo: JSON.parse(leerAjuste(ctx.db, 'ultimo_respaldo_zip') ?? 'null'),
      uso: { base, archivos: tamanoCarpeta(path.join(dirDatos, 'archivos')), copias_automaticas: tamanoCarpeta(dirAutomaticos), cache_imagenes: tamanoCarpeta(path.join(dirDatos, 'cache-imagenes')) },
    };
  });

  /** Genera, verifica y descarga el respaldo completo en ZIP. No cambia ningún dato del negocio. */
  app.get('/api/respaldos/descargar', async (req, rep) => {
    const q = z.object({ claves: z.enum(['0', '1']).optional() }).parse(req.query);
    const r = await crearRespaldoZip(ctx.db, dirDatos, { incluirClaves: q.claves === '1' });
    const resumen = {
      nombre: r.nombre,
      fecha: r.manifiesto.creado_en,
      tamano: r.tamano,
      archivos: r.manifiesto.archivos.length,
      tablas: r.manifiesto.base.tablas,
      incluye_claves: r.manifiesto.incluye_claves,
      verificado: r.verificacion.ok,
    };
    guardarAjuste(ctx.db, 'ultimo_respaldo_zip', JSON.stringify(resumen));
    auditar(ctx.db, usuarioId(req), 'respaldo.descargar', 'respaldo', r.nombre, { tamano: r.tamano, incluye_claves: r.manifiesto.incluye_claves });
    const flujo = fs.createReadStream(r.ruta);
    flujo.on('close', r.limpiar);
    rep
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="${r.nombre}"`)
      .header('Content-Length', String(r.tamano))
      .header('Cache-Control', 'no-store')
      .header('X-Lunett-Verificacion', 'ok');
    return rep.send(flujo);
  });

  /** Descarga una copia automática previa a una migración (solo la base de datos). */
  app.get('/api/respaldos/automaticos/:nombre', async (req, rep) => {
    const nombre = (req.params as { nombre: string }).nombre;
    if (!NOMBRE_AUTOMATICO.test(nombre)) throw new ErrorUsuario('Nombre de respaldo no válido.', 400);
    const ruta = path.join(dirAutomaticos, nombre);
    if (!fs.existsSync(ruta)) throw new ErrorUsuario('Ese respaldo no existe.', 404);
    auditar(ctx.db, usuarioId(req), 'respaldo.descargar_automatico', 'respaldo', nombre);
    rep.header('Content-Type', 'application/vnd.sqlite3').header('Content-Disposition', `attachment; filename="${nombre}"`).header('Cache-Control', 'no-store');
    return rep.send(fs.createReadStream(ruta));
  });

  /** Comprueba un ZIP de respaldo subido, sin restaurarlo ni tocar los datos en uso. */
  app.post('/api/respaldos/verificar', async (req) => {
    const parte = await req.file({ limits: { fileSize: 4 * 1024 * 1024 * 1024 } });
    if (!parte) throw new ErrorUsuario('No se recibió ningún archivo.');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-subida-'));
    try {
      const destino = path.join(tmp, 'respaldo.zip');
      await pipeline(parte.file, fs.createWriteStream(destino));
      if (parte.file.truncated) throw new ErrorUsuario('El archivo es demasiado grande.');
      const v = await verificarRespaldoZip(destino);
      return { ...v, manifiesto: v.manifiesto ? { ...v.manifiesto, archivos: undefined, total_archivos: v.manifiesto.archivos.length } : null };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}
