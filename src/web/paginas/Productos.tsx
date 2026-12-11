import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Cabecera, Cargando, rd, useAccion, useDatos } from '../util';

export interface EstadoProducto {
  precio: { estado: 'vigente'; precio_cent: number; procedencia: string; anterior_cent: number | null } | { estado: 'pendiente_revision'; motivo: string; compras: number[]; referencia_cent: number | null } | { estado: 'sin_compras' };
  foto_principal_aprobada: boolean;
  fotos: number;
  pendientes: string[];
  listo_para_publicar: boolean;
  whatalo: { id_externo: string; url: string | null; sincronizado_en: string | null } | null;
  es_componente_de: string[];
}
export interface ProductoFila {
  codigo: string;
  nombre: string | null;
  categoria: string | null;
  material: string | null;
  tipo: string;
  estado: string;
  publicar_web: number;
  estado_calculado: EstadoProducto;
}
export const TIPO_PRODUCTO: Record<string, string> = { venta: 'Para vender', empaque: 'Empaque', uso_interno: 'Uso interno' };

export function PrecioChip({ e }: { e: EstadoProducto['precio'] }) {
  if (e.estado === 'vigente') return <span title={e.procedencia}>{rd(e.precio_cent)}</span>;
  if (e.estado === 'pendiente_revision') return <span className="chip ambar" title={e.motivo}>Por revisar</span>;
  return <span className="tenue">Sin compras</span>;
}

const FILTROS: [string, string][] = [
  ['', 'Todos'],
  ['pendiente_precio', 'Sin precio vigente'],
  ['pendiente_fotos', 'Sin foto aprobada'],
  ['listos', 'Listos para publicar'],
  ['publicados', 'Vinculados con la tienda'],
];

export default function Productos() {
  const [params, setParams] = useSearchParams();
  const filtro = params.get('filtro') ?? '';
  const tipo = params.get('tipo') ?? '';
  const [buscar, setBuscar] = useState('');
  const { datos, error, recargar } = useDatos(() => {
    const q = new URLSearchParams();
    if (filtro) q.set('filtro', filtro);
    if (tipo) q.set('tipo', tipo);
    if (buscar.trim()) q.set('buscar', buscar.trim());
    return api<ProductoFila[]>('GET', `/api/productos?${q}`);
  }, [filtro, tipo]);
  const ir = useNavigate();
  const { ocupado, ejecutar } = useAccion();
  const [nuevo, setNuevo] = useState('');

  return (
    <>
      <Cabecera ojo="Catálogo" titulo="Productos">
        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!nuevo.trim()) return;
            const r = await ejecutar(() => api<{ codigo: string }>('POST', '/api/productos', { codigo: nuevo })).catch(() => undefined);
            if (r) ir(`/productos/${encodeURIComponent(r.codigo)}`);
          }}
        >
          <input placeholder="Código Lunett nuevo" value={nuevo} onChange={(e) => setNuevo(e.target.value.toUpperCase())} style={{ width: 170 }} />
          <button className="primario" disabled={ocupado}>
            Crear ficha
          </button>
        </form>
      </Cabecera>
      <div className="filtros">
        {FILTROS.map(([v, t]) => (
          <button key={v} className={`mini ${filtro === v ? 'activo' : ''}`} onClick={() => setParams(v ? { filtro: v } : {})}>
            {t}
          </button>
        ))}
        <select value={tipo} onChange={(e) => setParams({ ...(filtro ? { filtro } : {}), ...(e.target.value ? { tipo: e.target.value } : {}) })} style={{ width: 170 }}>
          <option value="">Todas las clases</option>
          {Object.entries(TIPO_PRODUCTO).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <form
          style={{ flex: 1, minWidth: 200 }}
          onSubmit={(e) => {
            e.preventDefault();
            recargar();
          }}
        >
          <input placeholder="Buscar código, nombre, categoría o material…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        </form>
      </div>
      {!datos ? (
        <Cargando error={error} />
      ) : datos.length === 0 ? (
        <div className="tarjeta vacio">No hay productos con este filtro.</div>
      ) : (
        <div className="tabla-contenedor">
          <table>
            <thead>
              <tr>
                <th>Código</th>
                <th>Nombre</th>
                <th>Clase</th>
                <th>Categoría</th>
                <th className="num">Precio vigente</th>
                <th className="num">Fotos</th>
                <th>Pendiente</th>
                <th>Tienda</th>
              </tr>
            </thead>
            <tbody>
              {datos.map((p) => (
                <tr key={p.codigo} className="fila-clic" onClick={() => ir(`/productos/${encodeURIComponent(p.codigo)}`)}>
                  <td>
                    <strong>{p.codigo}</strong>
                  </td>
                  <td>{p.nombre ?? <span className="tenue">Sin nombre</span>}</td>
                  <td>
                    {TIPO_PRODUCTO[p.tipo]}
                    {p.estado_calculado.es_componente_de.length > 0 && <div className="tenue"><small>componente de {p.estado_calculado.es_componente_de.join(', ')}</small></div>}
                  </td>
                  <td>{p.categoria ?? '—'}</td>
                  <td className="num">{p.tipo === 'venta' ? <PrecioChip e={p.estado_calculado.precio} /> : '—'}</td>
                  <td className="num">
                    {p.estado_calculado.fotos}
                    {p.estado_calculado.foto_principal_aprobada && ' ✓'}
                  </td>
                  <td style={{ fontSize: '0.8rem' }}>{p.estado_calculado.pendientes.length ? p.estado_calculado.pendientes.join(', ') : <span className="chip verde">Completo</span>}</td>
                  <td>
                    {p.estado_calculado.whatalo ? <span className="chip verde">Vinculado</span> : p.estado_calculado.listo_para_publicar ? <span className="chip oro">Listo</span> : p.publicar_web ? <span className="chip">Por publicar</span> : <span className="tenue">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
