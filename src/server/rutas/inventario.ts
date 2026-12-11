import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Contexto } from '../contexto.js';
import { usuarioId } from './auth.js';
import { leerArchivo } from './compras.js';
import { ErrorUsuario } from '../servicios/documentos.js';
import {
  historialInventario, registrarAjuste, listarCortes, crearCorteManual, crearCorteDesdeArchivo, detalleCorte, hojasDeCorte,
  guardarCorte, cambiarMapeoCorte, aplicarCorte, descartarCorte, TEXTO_REVISION,
} from '../servicios/inventario.js';
import { filasInventario, libroInventario } from '../servicios/exportarInventario.js';
import { claveProveedor, claveCategoria } from '../servicios/codigos.js';

// Fecha con hora (ISO, la envía el navegador ya en UTC) o solo fecha (se toma el final del día).
const fechaCorte = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z?)?$/, 'Fecha de corte no válida');

export function registrarRutasInventario(app: FastifyInstance, ctx: Contexto) {
  const filtroQ = z.object({ proveedor: z.string().max(200).optional(), categoria: z.string().max(80).optional() });

  app.get('/api/inventario/existencias', async (req) => {
    const q = filtroQ.parse(req.query);
    return { filas: filasInventario(ctx.db, q), revision: TEXTO_REVISION };
  });

  app.get('/api/inventario/filtros', async () => {
    const filas = filasInventario(ctx.db);
    const unicos = (xs: (string | null)[], clave: (x: string) => string) => {
      const m = new Map<string, string>();
      for (const x of xs) if (x && !m.has(clave(x))) m.set(clave(x), x);
      return [...m.values()].sort((a, b) => a.localeCompare(b, 'es'));
    };
    return { proveedores: unicos(filas.map((f) => f.proveedor), claveProveedor), categorias: unicos(filas.map((f) => f.categoria), claveCategoria) };
  });

  /** Descarga el inventario en Excel. Solo lee: no modifica existencias ni usa servicios externos. */
  app.get('/api/inventario/exportar', async (req, rep) => {
    const q = filtroQ.parse(req.query);
    const { buffer } = await libroInventario(ctx.db, q);
    const fecha = new Date().toISOString().slice(0, 10);
    rep
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="Inventario Lunett ${fecha}.xlsx"`)
      .header('Cache-Control', 'no-store');
    return rep.send(buffer);
  });

  app.get('/api/inventario/historial/:codigo', async (req) => historialInventario(ctx.db, (req.params as { codigo: string }).codigo));

  app.post('/api/inventario/ajustes', async (req) => {
    const b = z
      .object({ codigo: z.string().min(1).max(60), cantidad: z.number().int(), fecha: fechaCorte.nullable().optional(), nota: z.string().min(3).max(500), clave: z.string().min(8).max(80) })
      .strict()
      .parse(req.body);
    return registrarAjuste(ctx.db, b, usuarioId(req));
  });

  // ----- Inventario inicial -----
  app.get('/api/inventario/cortes', async () => listarCortes(ctx.db));

  app.post('/api/inventario/cortes', async (req) => {
    const b = z.object({ fecha_corte: fechaCorte, notas: z.string().max(2000).nullable().optional() }).strict().parse(req.body);
    return { id: crearCorteManual(ctx.db, b, usuarioId(req)) };
  });

  app.post('/api/inventario/cortes/archivo', async (req) => {
    const { buf, nombre, campos } = await leerArchivo(req);
    const f = fechaCorte.safeParse(campos.fecha_corte);
    if (!f.success) throw new ErrorUsuario('Indique la fecha y hora de corte del archivo exportado de Invoice Manager.');
    return crearCorteDesdeArchivo(ctx.db, ctx.almacen, buf, nombre, f.data, usuarioId(req));
  });

  app.get('/api/inventario/cortes/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    return { ...detalleCorte(ctx.db, id), hojas: await hojasDeCorte(ctx.db, ctx.almacen, id), textos_revision: TEXTO_REVISION };
  });

  const Linea = z.object({
    codigo: z.string().max(60).nullable(),
    descripcion: z.string().max(500).nullable(),
    cantidad: z.string().max(30).nullable(),
    incluir: z.boolean().optional(),
    fila_origen: z.number().int().nullable().optional(),
  });

  app.put('/api/inventario/cortes/:id', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = z
      .object({ fecha_corte: fechaCorte.optional(), notas: z.string().max(2000).nullable().optional(), lineas: z.array(Linea).max(5000).optional(), compras_incluidas: z.array(z.number().int()).max(5000).optional() })
      .strict()
      .parse(req.body);
    guardarCorte(ctx.db, id, b, usuarioId(req));
    return detalleCorte(ctx.db, id);
  });

  app.put('/api/inventario/cortes/:id/mapeo', async (req) => {
    const id = Number((req.params as { id: string }).id);
    const m = z
      .object({ hoja: z.string(), fila_encabezado: z.number().int().min(1), codigo: z.number().int().min(0), descripcion: z.number().int().min(0).nullable(), cantidad: z.number().int().min(0) })
      .strict()
      .parse(req.body);
    await cambiarMapeoCorte(ctx.db, ctx.almacen, id, m);
    return detalleCorte(ctx.db, id);
  });

  app.post('/api/inventario/cortes/:id/aplicar', async (req) => {
    const id = Number((req.params as { id: string }).id);
    return { ...aplicarCorte(ctx.db, id, usuarioId(req)), ...detalleCorte(ctx.db, id) };
  });

  app.post('/api/inventario/cortes/:id/descartar', async (req) => {
    const id = Number((req.params as { id: string }).id);
    descartarCorte(ctx.db, id, usuarioId(req));
    return detalleCorte(ctx.db, id);
  });
}
