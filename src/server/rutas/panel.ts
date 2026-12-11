import type { FastifyInstance } from 'fastify';
import type { Contexto } from '../contexto.js';
import { estadoProducto, Producto } from '../servicios/productos.js';

/** Panel principal: solo datos reales de la base de datos (sin ejemplos). */
export function registrarRutasPanel(app: FastifyInstance, ctx: Contexto) {
  app.get('/api/panel', async () => {
    const db = ctx.db;
    const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
    const productos = db.prepare(`SELECT * FROM productos WHERE estado <> 'archivado'`).all() as Producto[];
    const estados = productos.map((p) => ({ p, e: estadoProducto(db, p) }));
    const ultimaExistencia = db
      .prepare(`SELECT fecha_corte, aplicada_en, archivo_nombre FROM importaciones WHERE tipo='im_existencias' AND estado='aplicada' ORDER BY fecha_corte DESC, id DESC LIMIT 1`)
      .get() as { fecha_corte: string; aplicada_en: string; archivo_nombre: string } | undefined;
    return {
      facturas_pendientes_revision: n(`SELECT count(*) n FROM compras WHERE estado_compra IN ('borrador','en_revision')`),
      compras_confirmadas: n(`SELECT count(*) n FROM compras WHERE estado_compra = 'confirmada'`),
      compras_historicas: n(`SELECT count(*) n FROM compras WHERE estado_compra = 'referencia_historica'`),
      lineas_sin_codigo: n(`SELECT count(*) n FROM lineas_compra l JOIN compras c ON c.id_compra=l.id_compra WHERE c.estado_compra IN ('confirmada','en_revision','borrador') AND l.codigo_producto IS NULL`),
      productos_total: productos.length,
      productos_pendiente_precio: estados.filter((x) => x.p.tipo === 'venta' && x.e.pendientes.includes('precio')).length,
      productos_pendiente_fotos: estados.filter((x) => x.e.pendientes.includes('fotos')).length,
      productos_listos_publicar: estados.filter((x) => x.e.listo_para_publicar && !x.e.whatalo).length,
      productos_publicados: estados.filter((x) => x.e.whatalo).length,
      errores_sincronizacion: n(`SELECT count(*) n FROM operaciones_sync WHERE estado IN ('fallida','incierta','conflicto')`),
      operaciones_por_aprobar: n(`SELECT count(*) n FROM operaciones_sync WHERE estado = 'requiere_aprobacion'`),
      pasos_manuales: n(`SELECT count(*) n FROM operaciones_sync WHERE estado = 'pendiente_manual'`),
      inventario_actualizado: ultimaExistencia ?? null,
    };
  });

  app.get('/api/auditoria', async () => ctx.db.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 200').all());
}
