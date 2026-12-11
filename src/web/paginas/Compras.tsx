import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, subir } from '../api';
import { RevisionEmpaque } from '../componentes/RevisionEmpaque';
import { Cabecera, Cargando, Chip, ESTADO_COMPRA, fecha, fechaHora, rd, useAccion, useDatos } from '../util';

interface FilaCompra {
  id_compra: number;
  proveedor: string | null;
  numero_factura: string | null;
  fecha_compra: string | null;
  moneda: string;
  total_pagado_cent: number | null;
  estado_compra: string;
  origen: string;
  lineas: number;
  unidades: number;
  sin_codigo: number;
  sin_precio: number;
  creado_en: string;
}

const FILTROS: [string, string][] = [
  ['', 'Todas'],
  ['revision', 'Por revisar'],
  ['confirmada', 'Confirmadas'],
  ['referencia_historica', 'Históricas (Excel)'],
  ['anulada', 'Anuladas'],
];

export default function Compras() {
  const [params, setParams] = useSearchParams();
  const filtro = params.get('estado') ?? '';
  const [buscar, setBuscar] = useState('');
  const { datos, error, recargar } = useDatos(async () => {
    const q = new URLSearchParams();
    if (filtro && filtro !== 'revision') q.set('estado', filtro);
    if (buscar.trim()) q.set('buscar', buscar.trim());
    const filas = await api<FilaCompra[]>('GET', `/api/compras?${q}`);
    return filtro === 'revision' ? filas.filter((f) => ['borrador', 'en_revision'].includes(f.estado_compra)) : filas;
  }, [filtro]);
  const { datos: imps } = useDatos(() => api<{ id: number; tipo: string; archivo_nombre: string; estado: string; origen: string; creado_en: string; aplicada_en: string | null }[]>('GET', '/api/importaciones'));
  const ir = useNavigate();
  const { ocupado, ejecutar } = useAccion();
  const excel = useRef<HTMLInputElement>(null);

  return (
    <>
      <Cabecera ojo="Compras" titulo="Compras y facturas">
        <button disabled={ocupado} onClick={() => excel.current?.click()}>
          {ocupado ? 'Analizando…' : 'Importar Excel de inventario'}
        </button>
        <Link className="boton primario" to="/nueva-compra">
          Nueva compra
        </Link>
        <input
          ref={excel}
          type="file"
          hidden
          accept=".xlsx,.csv"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const r = await ejecutar(() => subir<{ importacion: { id: number } }>('/api/importaciones/excel_inventario', [f])).catch(() => undefined);
            if (r) ir(`/importaciones/${r.importacion.id}`);
          }}
        />
      </Cabecera>
      <RevisionEmpaque alCorregir={recargar} />

      <div className="filtros">
        {FILTROS.map(([v, t]) => (
          <button key={v} className={`mini ${filtro === v ? 'activo' : ''}`} onClick={() => setParams(v ? { estado: v } : {})}>
            {t}
          </button>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            recargar();
          }}
          style={{ flex: 1, minWidth: 200 }}
        >
          <input placeholder="Buscar proveedor, factura, código o descripción…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        </form>
      </div>

      {!datos ? (
        <Cargando error={error} />
      ) : datos.length === 0 ? (
        <div className="tarjeta vacio">No hay compras con este filtro.</div>
      ) : (
        <div className="tabla-contenedor">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Proveedor</th>
                <th>Factura</th>
                <th>Fecha</th>
                <th className="num">Líneas</th>
                <th className="num">Unidades</th>
                <th className="num">Total factura</th>
                <th>Pendientes</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {datos.map((c) => (
                <tr key={c.id_compra} className="fila-clic" onClick={() => ir(`/compras/${c.id_compra}`)}>
                  <td>{c.id_compra}</td>
                  <td>{c.proveedor ?? <span className="tenue">Sin indicar</span>}</td>
                  <td>{c.numero_factura ?? <span className="tenue">Pendiente</span>}</td>
                  <td>{c.fecha_compra ? fecha(c.fecha_compra) : <span className="tenue">Pendiente</span>}</td>
                  <td className="num">{c.lineas}</td>
                  <td className="num">{c.unidades}</td>
                  <td className="num">{c.total_pagado_cent != null ? (c.moneda === 'DOP' ? rd(c.total_pagado_cent) : `${c.moneda} ${(c.total_pagado_cent / 100).toFixed(2)}`) : '—'}</td>
                  <td>
                    {c.sin_codigo > 0 && <span className="chip ambar">{c.sin_codigo} sin código</span>} {c.sin_precio > 0 && c.estado_compra !== 'anulada' && <span className="chip">{c.sin_precio} sin precio</span>}
                  </td>
                  <td>
                    <Chip mapa={ESTADO_COMPRA} valor={c.estado_compra} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {imps && imps.filter((i) => i.tipo === 'excel_inventario').length > 0 && (
        <div className="tarjeta" style={{ marginTop: 22 }}>
          <h3>Historial de importaciones del Excel</h3>
          <div className="tabla-contenedor">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Archivo</th>
                  <th>Origen</th>
                  <th>Creada</th>
                  <th>Aplicada</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {imps
                  .filter((i) => i.tipo === 'excel_inventario')
                  .map((i) => (
                    <tr key={i.id} className="fila-clic" onClick={() => ir(`/importaciones/${i.id}`)}>
                      <td>{i.id}</td>
                      <td>{i.archivo_nombre}</td>
                      <td>{i.origen === 'onedrive' ? 'OneDrive' : 'Subida'}</td>
                      <td>{fechaHora(i.creado_en)}</td>
                      <td>{fechaHora(i.aplicada_en)}</td>
                      <td>
                        <span className={`chip ${i.estado === 'aplicada' ? 'verde' : i.estado === 'descartada' ? '' : 'ambar'}`}>{i.estado === 'vista_previa' ? 'Vista previa' : i.estado === 'aplicada' ? 'Aplicada' : 'Descartada'}</span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
