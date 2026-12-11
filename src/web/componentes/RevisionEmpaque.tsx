import { Link } from 'react-router-dom';
import { api } from '../api';
import { fecha, rd, useAccion, useDatos } from '../util';

interface CompraConEmpaque {
  id_compra: number;
  proveedor: string | null;
  fecha_compra: string | null;
  numero_factura: string | null;
  referencia_invoice_manager: string | null;
  origen: string;
  estado_compra: string;
  lineas: number;
  empaque_min_cent: number;
  empaque_max_cent: number;
}

/**
 * Compras ya confirmadas o históricas cuyo costo incluye el empaque (criterio anterior).
 * Solo se corrigen cuando la propietaria lo pide; no cambia precios, cantidades ni inventario.
 */
export function RevisionEmpaque({ alCorregir }: { alCorregir?: () => void }) {
  const { datos, recargar } = useDatos(() => api<{ compras: CompraConEmpaque[] }>('GET', '/api/compras/revision-empaque'));
  const { ocupado, ejecutar } = useAccion();
  const compras = datos?.compras ?? [];
  if (!compras.length) return null;
  const lineas = compras.reduce((a, c) => a + c.lineas, 0);

  async function corregir(ids: number[]) {
    const texto =
      ids.length === 1
        ? `¿Quitar el empaque del costo por unidad de la compra #${ids[0]}? Los precios, cantidades e inventario no cambian.`
        : `¿Quitar el empaque del costo por unidad de estas ${ids.length} compras (${lineas} líneas)? Los precios, cantidades e inventario no cambian.`;
    if (!window.confirm(texto)) return;
    const r = await ejecutar(() => api<{ compras: number; lineas: number }>('POST', '/api/compras/revision-empaque/aplicar', { ids })).catch(() => undefined);
    if (r) {
      recargar();
      alCorregir?.();
    }
  }

  return (
    <div className="tarjeta aviso-tarjeta">
      <h2>Costos con empaque incluido</h2>
      <p>
        <strong>
          {compras.length} compra{compras.length === 1 ? '' : 's'} ya confirmada{compras.length === 1 ? '' : 's'} o histórica{compras.length === 1 ? '' : 's'} ({lineas} líneas)
        </strong>{' '}
        tienen el empaque o regalo sumado al costo por unidad. Ahora el empaque es solo una referencia para el precio de venta y no forma parte del costo. Estas compras no se han cambiado: revíselas y corríjalas cuando lo decida.
      </p>
      <p className="tenue">
        <small>La corrección solo resta el empaque del costo por unidad de esas líneas. No cambia precios aprobados, cantidades, inventario, el total de la factura ni crea gastos. Queda registrada en el historial.</small>
      </p>
      <details>
        <summary>Ver las compras</summary>
        <div className="tabla-contenedor" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>Compra</th>
                <th>Proveedor</th>
                <th>Fecha</th>
                <th>PUR / factura</th>
                <th className="num">Líneas</th>
                <th className="num">Empaque por unidad</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {compras.map((c) => (
                <tr key={c.id_compra}>
                  <td>
                    <Link to={`/compras/${c.id_compra}`}>#{c.id_compra}</Link>
                    {c.origen === 'excel' && <small className="tenue"> Excel</small>}
                  </td>
                  <td>{c.proveedor ?? '—'}</td>
                  <td>{c.fecha_compra ? fecha(c.fecha_compra) : 'sin fecha'}</td>
                  <td>{c.referencia_invoice_manager || c.numero_factura || '—'}</td>
                  <td className="num">{c.lineas}</td>
                  <td className="num">{c.empaque_min_cent === c.empaque_max_cent ? rd(c.empaque_min_cent) : `${rd(c.empaque_min_cent)} – ${rd(c.empaque_max_cent)}`}</td>
                  <td>
                    <button className="mini" disabled={ocupado} onClick={() => corregir([c.id_compra])}>
                      Corregir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="acciones">
        <button className="oro" disabled={ocupado} onClick={() => corregir(compras.map((c) => c.id_compra))}>
          Quitar el empaque del costo en las {compras.length} compras
        </button>
      </div>
    </div>
  );
}
