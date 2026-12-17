import { Link } from 'react-router-dom';
import { api } from '../api';
import { Cabecera, Cargando, fecha, fechaHora, useDatos } from '../util';

interface Panel {
  facturas_pendientes_revision: number;
  compras_confirmadas: number;
  compras_historicas: number;
  lineas_sin_codigo: number;
  productos_total: number;
  productos_pendiente_precio: number;
  productos_pendiente_fotos: number;
  productos_listos_publicar: number;
  productos_publicados: number;
  errores_sincronizacion: number;
  operaciones_por_aprobar: number;
  pasos_manuales: number;
  inventario_actualizado: { fecha_corte: string; aplicada_en: string; archivo_nombre: string } | null;
}

export default function Inicio() {
  const { datos: p, error } = useDatos(() => api<Panel>('GET', '/api/panel'));
  const { datos: con } = useDatos(() => api<{ sistema: string; nombre: string; estado: string }[]>('GET', '/api/conexiones'));
  const { datos: ex } = useDatos(() => api<{ fuente: string | null; alerta: boolean; dias_sin_actualizar: number | null; alerta_dias: number }>('GET', '/api/catalogo-digital/existencias'));
  if (!p) return <Cargando error={error} />;
  const vacio = p.productos_total === 0 && p.compras_confirmadas === 0 && p.facturas_pendientes_revision === 0 && p.compras_historicas === 0;
  return (
    <>
      <Cabecera ojo="Lunett Studio" titulo="Inicio">
        <Link className="boton primario" to="/nueva-compra">
          Nueva compra
        </Link>
      </Cabecera>

      {ex?.alerta && (
        <div className="aviso alerta siguiente-paso">
          <span>
            <strong>Existencias del catálogo desactualizadas.</strong>{' '}
            {ex.dias_sin_actualizar === null ? 'Todavía no hay existencias importadas.' : `Última actualización hace ${ex.dias_sin_actualizar} día(s).`}{' '}
            {ex.fuente === 'invoice_manager' ? 'Importe el archivo de existencias de Invoice Manager.' : ''}
          </span>
          <Link className="boton" to={ex.fuente === 'invoice_manager' ? '/inventario' : '/catalogo-digital'}>
            {ex.fuente === 'invoice_manager' ? 'Importar existencias' : 'Ver Catálogo Digital'}
          </Link>
        </div>
      )}

      {vacio && (
        <div className="tarjeta">
          <h2>Para empezar</h2>
          <p className="tenue">Todavía no hay datos. Todas las cifras de esta pantalla salen de la base de datos; no se muestran ejemplos.</p>
          <ol>
            <li>
              Importe su Excel <em>Inventario LUNETT.xlsx</em> en <Link to="/compras">Compras y facturas → Importar Excel</Link> para traer el historial de compras y precios.
            </li>
            <li>
              Cargue las facturas nuevas en <Link to="/nueva-compra">Nueva compra</Link>.
            </li>
            <li>
              Suba las existencias exportadas de Invoice Manager en <Link to="/inventario">Inventario y ventas</Link>.
            </li>
          </ol>
        </div>
      )}

      <div className="rejilla k4" style={{ marginBottom: 22 }}>
        <Dato valor={p.facturas_pendientes_revision} rotulo="Facturas pendientes de revisión" a="/compras?estado=revision" alerta={p.facturas_pendientes_revision > 0} />
        <Dato valor={p.compras_confirmadas} rotulo="Compras confirmadas" a="/compras?estado=confirmada" />
        <Dato valor={p.productos_pendiente_precio} rotulo="Productos sin precio vigente" a="/productos?filtro=pendiente_precio" alerta={p.productos_pendiente_precio > 0} />
        <Dato valor={p.lineas_sin_codigo} rotulo="Líneas sin código Lunett" a="/compras" alerta={p.lineas_sin_codigo > 0} />
        <Dato valor={p.productos_pendiente_fotos} rotulo="Productos sin foto principal aprobada" a="/productos?filtro=pendiente_fotos" />
        <Dato valor={p.productos_listos_publicar} rotulo="Listos para publicar" a="/productos?filtro=listos" />
        <Dato valor={p.errores_sincronizacion} rotulo="Errores de sincronización" a="/conexiones" alerta={p.errores_sincronizacion > 0} />
        <Dato valor={p.operaciones_por_aprobar + p.pasos_manuales} rotulo="Cambios por aprobar y pasos manuales" a="/conexiones" />
      </div>

      <div className="rejilla k2">
        <div className="tarjeta">
          <h3>Inventario</h3>
          {p.inventario_actualizado ? (
            <p>
              Existencias de Invoice Manager al <strong>{fechaHora(p.inventario_actualizado.fecha_corte)}</strong>
              <br />
              <small>
                Archivo {p.inventario_actualizado.archivo_nombre}, importado el {fecha(p.inventario_actualizado.aplicada_en)}.
              </small>
            </p>
          ) : (
            <p className="tenue">Aún no se han importado existencias de Invoice Manager. Las cantidades compradas del Excel no se usan como inventario.</p>
          )}
          <Link to="/inventario">Ver inventario y ventas →</Link>
        </div>
        <div className="tarjeta">
          <h3>Catálogo</h3>
          <p>
            {p.productos_total} productos · {p.productos_publicados} vinculados con la tienda · {p.compras_historicas} compras históricas del Excel
          </p>
          <Link to="/productos">Ver productos →</Link>
        </div>
        <div className="tarjeta">
          <h3>Conexiones</h3>
          {con ? (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {con.map((c) => (
                <li key={c.sistema} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0' }}>
                  <span>{c.nombre}</span>
                  <EstadoCon e={c.estado} />
                </li>
              ))}
            </ul>
          ) : (
            <Cargando />
          )}
        </div>
      </div>
    </>
  );
}

function EstadoCon({ e }: { e: string }) {
  const m: Record<string, [string, string]> = { no_configurado: ['No configurado', ''], conectado: ['Conectado', 'verde'], error: ['Error', 'rojo'], requiere_autorizacion: ['Requiere autorización', 'ambar'] };
  const [t, c] = m[e] ?? [e, ''];
  return <span className={`chip ${c}`}>{t}</span>;
}

function Dato({ valor, rotulo, a, alerta }: { valor: number; rotulo: string; a: string; alerta?: boolean }) {
  return (
    <Link to={a} className={`dato ${alerta ? 'alerta' : ''}`}>
      <div className="valor">{valor}</div>
      <div className="rotulo">{rotulo}</div>
    </Link>
  );
}
