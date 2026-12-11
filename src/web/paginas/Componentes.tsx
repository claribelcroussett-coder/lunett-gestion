import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Cabecera, Cargando, rd, useAccion, useDatos } from '../util';
import { TIPO_PRODUCTO } from './Productos';

interface DetalleComp {
  total_cent: number | null;
  detalle: { codigo: string; cantidad: string; costo_unitario_cent: number | null; subtotal_cent: number | null }[];
  avisos: string[];
}

/** Editor de la composición de una pieza armada (p. ej. collar = dije + cadena). */
export function EditorComponentes({ codigo, detalle, alGuardar }: { codigo: string; detalle: DetalleComp; alGuardar: () => void }) {
  const [filas, setFilas] = useState<{ componente_codigo: string; cantidad: string }[]>([]);
  const { ocupado, ejecutar } = useAccion();
  useEffect(() => setFilas(detalle.detalle.map((d) => ({ componente_codigo: d.codigo, cantidad: d.cantidad }))), [detalle]);
  return (
    <>
      <div className="tabla-contenedor">
        <table className="editable">
          <thead>
            <tr>
              <th>Componente (código Lunett)</th>
              <th className="num">Cantidad</th>
              <th className="num">Costo unit. vigente</th>
              <th className="num">Subtotal</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => {
              const d = detalle.detalle.find((x) => x.codigo === f.componente_codigo);
              return (
                <tr key={i}>
                  <td>
                    <input value={f.componente_codigo} onChange={(e) => setFilas(filas.map((x, j) => (j === i ? { ...x, componente_codigo: e.target.value.toUpperCase() } : x)))} />
                  </td>
                  <td>
                    <input inputMode="decimal" className="num" value={f.cantidad} onChange={(e) => setFilas(filas.map((x, j) => (j === i ? { ...x, cantidad: e.target.value.replace(',', '.') } : x)))} style={{ width: 80 }} />
                  </td>
                  <td className="num calc">{rd(d?.costo_unitario_cent)}</td>
                  <td className="num calc">{rd(d?.subtotal_cent)}</td>
                  <td>
                    <button className="mini peligro" onClick={() => setFilas(filas.filter((_, j) => j !== i))}>
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
            {filas.length === 0 && (
              <tr>
                <td colSpan={5} className="tenue">
                  No es una pieza armada.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {detalle.total_cent != null && detalle.detalle.length > 0 && (
        <p>
          Costo por componentes: <strong>{rd(detalle.total_cent)}</strong>
        </p>
      )}
      {detalle.avisos.map((a, i) => (
        <div key={i} className="aviso alerta">
          {a}
        </div>
      ))}
      <div className="acciones">
        <button onClick={() => setFilas([...filas, { componente_codigo: '', cantidad: '1' }])}>+ Añadir componente</button>
        <button
          className="primario"
          disabled={ocupado}
          onClick={() =>
            ejecutar(() => api('PUT', `/api/productos/${encodeURIComponent(codigo)}/componentes`, { componentes: filas.filter((f) => f.componente_codigo.trim()) }), 'Componentes guardados.')
              .then(alGuardar)
              .catch(() => {})
          }
        >
          Guardar componentes
        </button>
      </div>
      <p className="tenue">
        <small>Los componentes deben existir como fichas (clasifíquelos como «Empaque» o «Uso interno» si no se venden solos, para que nunca se publiquen).</small>
      </p>
    </>
  );
}

export default function Componentes() {
  const { datos, error } = useDatos(() => api<({ producto: { codigo: string; nombre: string | null; tipo: string } } & DetalleComp)[]>('GET', '/api/componentes'));
  return (
    <>
      <Cabecera ojo="Catálogo" titulo="Componentes y piezas armadas" />
      <p className="tenue">Relacione cada producto final con sus componentes y cantidades. Para crear una nueva composición, abra la ficha del producto final y use «Componentes».</p>
      {!datos ? (
        <Cargando error={error} />
      ) : datos.length === 0 ? (
        <div className="tarjeta vacio">Aún no hay piezas armadas.</div>
      ) : (
        <div className="tabla-contenedor">
          <table>
            <thead>
              <tr>
                <th>Producto final</th>
                <th>Clase</th>
                <th>Componentes</th>
                <th className="num">Costo por componentes</th>
                <th>Avisos</th>
              </tr>
            </thead>
            <tbody>
              {datos.map((p) => (
                <tr key={p.producto.codigo}>
                  <td>
                    <Link to={`/productos/${encodeURIComponent(p.producto.codigo)}`}>
                      <strong>{p.producto.codigo}</strong>
                    </Link>{' '}
                    {p.producto.nombre}
                  </td>
                  <td>{TIPO_PRODUCTO[p.producto.tipo]}</td>
                  <td>
                    {p.detalle.map((d) => (
                      <div key={d.codigo}>
                        {d.cantidad} × <Link to={`/productos/${encodeURIComponent(d.codigo)}`}>{d.codigo}</Link>
                      </div>
                    ))}
                  </td>
                  <td className="num">{p.total_cent != null ? rd(p.total_cent) : <span className="chip ambar">Incompleto</span>}</td>
                  <td style={{ fontSize: '0.82rem' }}>{p.avisos.join(' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
