import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Cabecera, Cargando, Chip, ESTADO_COMPRA, fecha, fechaHora, rd, useAccion, useDatos } from '../util';
import { EstadoProducto, TIPO_PRODUCTO } from './Productos';
import { GaleriaProducto } from './Fotos';
import { EditorComponentes } from './Componentes';
import { copiarEnlace } from './CatalogoDigital';
import { useAviso } from '../util';

interface Detalle {
  producto: Record<string, any>;
  estado: EstadoProducto;
  historial: { id_compra: number; id_linea_compra: number; fecha_compra: string | null; secuencia_compra: number | null; proveedor: string | null; numero_factura: string | null; precio_venta_final_cent: number | null; precio_estado: string; origen: string; origen_hoja: string | null; origen_fila: number | null; costo_unitario_total_cent: number | null; cantidad_comprada: number | null; unidad_compra: string; estado_compra: string }[];
  componentes: { total_cent: number | null; detalle: { codigo: string; cantidad: string; costo_unitario_cent: number | null; subtotal_cent: number | null }[]; avisos: string[] };
  fotos: any[];
  externos: { sistema: string; id_externo: string; url: string | null; sincronizado_en: string | null; ultimo_estado_remoto: string | null }[];
  existencia: { cantidad: string; fecha_corte: string; archivo_nombre: string } | null;
  lineas_sin_compra_confirmada: { id_compra: number; estado_compra: string }[];
}

export default function ProductoDetalle() {
  const { codigo } = useParams();
  const cod = decodeURIComponent(codigo!);
  const { datos: d, error, recargar } = useDatos(() => api<Detalle>('GET', `/api/productos/${encodeURIComponent(cod)}`), [cod]);
  const [f, setF] = useState<Record<string, any>>({});
  const { ocupado, ejecutar } = useAccion();
  useEffect(() => {
    if (d) setF({ ...d.producto });
  }, [d]);
  if (!d) return <Cargando error={error} />;
  const p = d.producto;
  const e = d.estado;
  const campos = ['nombre', 'categoria', 'material', 'descripcion_web', 'unidad_venta', 'tipo', 'publicar_web', 'notas'];
  const cambios = Object.fromEntries(campos.filter((k) => (f[k] ?? null) !== (p[k] ?? null)).map((k) => [k, f[k]]));
  const guardar = (extra: Record<string, unknown> = {}) =>
    ejecutar(() => api('PATCH', `/api/productos/${encodeURIComponent(cod)}`, { ...cambios, ...extra }), 'Ficha guardada.')
      .then(recargar)
      .catch(() => {});
  const wa = d.externos.find((x) => x.sistema === 'whatalo');

  return (
    <>
      <Cabecera ojo={`Ficha · ${TIPO_PRODUCTO[p.tipo]}`} titulo={`${p.codigo}${p.nombre ? ' — ' + p.nombre : ''}`}>
        <span className={`chip ${p.estado === 'aprobado' ? 'verde' : p.estado === 'archivado' ? '' : 'ambar'}`}>{p.estado === 'aprobado' ? 'Ficha aprobada' : p.estado === 'archivado' ? 'Archivado' : 'Borrador'}</span>
        {e.listo_para_publicar && <span className="chip oro">Lista para publicar</span>}
      </Cabecera>

      {e.pendientes.length > 0 && (
        <div className="aviso alerta">
          <strong>Pendiente:</strong> {e.pendientes.join(', ')}.
        </div>
      )}
      {d.lineas_sin_compra_confirmada.length > 0 && (
        <div className="aviso info">
          Este código aparece en compras aún sin confirmar: {d.lineas_sin_compra_confirmada.map((x) => <Link key={x.id_compra} to={`/compras/${x.id_compra}`}>#{x.id_compra} </Link>)}
        </div>
      )}

      <div className="rejilla k2">
        <div className="tarjeta">
          <h2>Ficha</h2>
          <div className="campos">
            <label className="campo ancho">
              <span>Nombre</span>
              <input value={f.nombre ?? ''} onChange={(x) => setF({ ...f, nombre: x.target.value })} />
            </label>
            <label className="campo">
              <span>Clase</span>
              <select value={f.tipo} onChange={(x) => setF({ ...f, tipo: x.target.value, publicar_web: x.target.value === 'venta' ? f.publicar_web : 0 })}>
                {Object.entries(TIPO_PRODUCTO).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="campo">
              <span>Categoría</span>
              <input value={f.categoria ?? ''} onChange={(x) => setF({ ...f, categoria: x.target.value })} />
            </label>
            <label className="campo">
              <span>Material</span>
              <input value={f.material ?? ''} onChange={(x) => setF({ ...f, material: x.target.value })} />
            </label>
            <label className="campo">
              <span>Unidad de venta</span>
              <input value={f.unidad_venta ?? ''} placeholder="unidad, par, juego…" onChange={(x) => setF({ ...f, unidad_venta: x.target.value })} />
            </label>
            <label className="campo ancho">
              <span>Descripción comercial (catálogo digital y tienda web)</span>
              <textarea rows={4} value={f.descripcion_web ?? ''} onChange={(x) => setF({ ...f, descripcion_web: x.target.value })} />
            </label>
            <label className="campo ancho">
              <span>Notas internas</span>
              <textarea value={f.notas ?? ''} onChange={(x) => setF({ ...f, notas: x.target.value })} />
            </label>
            <label className="check ancho">
              <input type="checkbox" disabled={f.tipo !== 'venta'} checked={!!f.publicar_web} onChange={(x) => setF({ ...f, publicar_web: x.target.checked ? 1 : 0 })} />
              Publicar en www.lunettstudio.com {f.tipo !== 'venta' && <small className="tenue">(solo productos para vender)</small>}
            </label>
          </div>
          <div className="acciones">
            <button className="primario" disabled={ocupado || Object.keys(cambios).length === 0} onClick={() => guardar()}>
              Guardar ficha
            </button>
            {p.estado !== 'aprobado' && (
              <button className="oro" disabled={ocupado} onClick={() => guardar({ estado: 'aprobado' })}>
                Aprobar ficha
              </button>
            )}
            {p.estado === 'aprobado' && (
              <button disabled={ocupado} onClick={() => guardar({ estado: 'borrador' })}>
                Volver a borrador
              </button>
            )}
            {p.estado !== 'archivado' && (
              <button className="peligro" disabled={ocupado} onClick={() => confirm('¿Archivar este producto?') && guardar({ estado: 'archivado' })}>
                Archivar
              </button>
            )}
          </div>
        </div>

        <div>
          <div className="tarjeta">
            <h2>Precio vigente</h2>
            {e.precio.estado === 'vigente' ? (
              <>
                <div style={{ fontFamily: 'var(--serif)', fontSize: '2.2rem' }}>{rd(e.precio.precio_cent)}</div>
                <p className="tenue">
                  <small>Procedencia: {e.precio.procedencia}</small>
                  {e.precio.anterior_cent != null && e.precio.anterior_cent !== e.precio.precio_cent && (
                    <>
                      <br />
                      <small>Precio de la compra anterior: {rd(e.precio.anterior_cent)}</small>
                    </>
                  )}
                </p>
              </>
            ) : e.precio.estado === 'pendiente_revision' ? (
              <div className="aviso alerta">
                <strong>Pendiente de revisión:</strong> {e.precio.motivo}
                {e.precio.referencia_cent != null && <div>Referencia (no aplicada): {rd(e.precio.referencia_cent)}</div>}
              </div>
            ) : (
              <p className="tenue">Sin compras confirmadas para este código.</p>
            )}
            <p className="tenue">
              <small>Regla: manda el precio final aprobado de la compra confirmada más reciente por fecha y secuencia.</small>
            </p>
          </div>
          <div className="tarjeta">
            <h2>Inventario y tienda</h2>
            <p>
              Existencia (Invoice Manager):{' '}
              {d.existencia ? (
                <>
                  <strong>{d.existencia.cantidad}</strong> <small className="tenue">al {fechaHora(d.existencia.fecha_corte)}</small>
                </>
              ) : (
                <span className="tenue">sin datos importados</span>
              )}
            </p>
            {d.externos.length === 0 && <p className="tenue">Sin identificadores externos.</p>}
            {d.externos.map((x) => (
              <p key={x.sistema}>
                {x.sistema === 'whatalo' ? 'WhatAlo' : x.sistema === 'invoice_manager' ? 'Invoice Manager' : x.sistema}: <code>{x.id_externo}</code>{' '}
                {x.url && (
                  <a href={x.url} target="_blank" rel="noreferrer">
                    ver en la tienda
                  </a>
                )}
                <br />
                <small className="tenue">Sincronizado {fechaHora(x.sincronizado_en)}</small>
              </p>
            ))}
            {!wa && p.tipo === 'venta' && (
              <p>
                <Link to="/conexiones#whatalo">Vincular con un producto existente de la tienda →</Link>
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="tarjeta">
        <h2>Historial de compras</h2>
        {d.historial.length === 0 ? (
          <p className="tenue">Sin compras confirmadas ni históricas.</p>
        ) : (
          <div className="tabla-contenedor">
            <table>
              <thead>
                <tr>
                  <th>Compra</th>
                  <th>Fecha</th>
                  <th>Sec.</th>
                  <th>Proveedor</th>
                  <th>Factura</th>
                  <th className="num">Cantidad</th>
                  <th className="num" title="Costo neto + envío. No incluye empaque">Costo unit. (sin empaque)</th>
                  <th className="num">Precio final</th>
                  <th>Origen</th>
                </tr>
              </thead>
              <tbody>
                {d.historial.map((h) => (
                  <tr key={h.id_linea_compra}>
                    <td>
                      <Link to={`/compras/${h.id_compra}`}>#{h.id_compra}</Link> <Chip mapa={ESTADO_COMPRA} valor={h.estado_compra} />
                    </td>
                    <td>{h.fecha_compra ? fecha(h.fecha_compra) : <span className="chip ambar">Sin fecha</span>}</td>
                    <td>{h.secuencia_compra ?? '—'}</td>
                    <td>{h.proveedor ?? '—'}</td>
                    <td>{h.numero_factura ?? '—'}</td>
                    <td className="num">
                      {h.cantidad_comprada ?? '—'} {h.unidad_compra !== 'unidad' ? h.unidad_compra : ''}
                    </td>
                    <td className="num">{rd(h.costo_unitario_total_cent)}</td>
                    <td className="num">{h.precio_estado === 'aprobado' ? rd(h.precio_venta_final_cent) : <span className="tenue">Pendiente</span>}</td>
                    <td style={{ fontSize: '0.8rem' }}>{h.origen === 'excel' ? `Excel: ${h.origen_hoja} fila ${h.origen_fila}` : h.origen === 'factura' ? 'Factura' : 'Manual'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <SeccionCatalogo codigo={cod} tipo={p.tipo} />

      <div className="tarjeta">
        <h2>Fotos</h2>
        <GaleriaProducto codigo={cod} fotos={d.fotos} alCambiar={recargar} />
      </div>

      <div className="tarjeta">
        <h2>Componentes (pieza armada)</h2>
        {e.es_componente_de.length > 0 && <p className="tenue">Este artículo es componente de: {e.es_componente_de.map((c) => <Link key={c} to={`/productos/${encodeURIComponent(c)}`}>{c} </Link>)}</p>}
        <EditorComponentes codigo={cod} detalle={d.componentes} alGuardar={recargar} />
      </div>
    </>
  );
}

interface DatosCatalogo {
  nombre_comercial: string | null;
  publicado: boolean;
  destacado: boolean;
  novedad: boolean;
  temporada: string | null;
  colecciones: number[];
  visible: boolean;
  motivos: string[];
}

/** Opciones del Catálogo Digital de este código. No toca precio, costo ni existencias: esos salen del inventario. */
function SeccionCatalogo({ codigo, tipo }: { codigo: string; tipo: string }) {
  const { datos: d, recargar } = useDatos(() => api<DatosCatalogo>('GET', `/api/productos/${encodeURIComponent(codigo)}/catalogo`), [codigo]);
  const { datos: cols } = useDatos(() => api<{ id: number; nombre: string; activa: number }[]>('GET', '/api/colecciones'));
  const [f, setF] = useState<DatosCatalogo | null>(null);
  const { ocupado, ejecutar } = useAccion();
  const avisar = useAviso();
  useEffect(() => {
    if (d) setF({ ...d });
  }, [d]);
  // Acceso directo desde la tabla del Catálogo Digital (#catalogo).
  useEffect(() => {
    if (d && location.hash === '#catalogo') setTimeout(() => document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }, [!!d]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d || !f) return null;
  const enlace = `${location.origin}/catalogo/p/${encodeURIComponent(codigo)}`;
  const cambiado = JSON.stringify({ ...f, visible: 0, motivos: 0 }) !== JSON.stringify({ ...d, visible: 0, motivos: 0 });
  return (
    <div className="tarjeta" id="catalogo">
      <h2>Catálogo digital</h2>
      {tipo !== 'venta' ? (
        <p className="tenue">Solo los productos para vender se publican en el catálogo.</p>
      ) : (
        <>
          <p>
            {d.visible ? <span className="chip verde">Visible para clientes</span> : <span className="chip ambar">No visible: {d.motivos.join(', ')}</span>}
          </p>
          <div className="campos">
            <label className="campo ancho">
              <span>Nombre comercial (el que ven los clientes)</span>
              <input value={f.nombre_comercial ?? ''} placeholder="Si lo deja vacío se usa el nombre de la ficha" onChange={(e) => setF({ ...f, nombre_comercial: e.target.value })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={f.publicado} onChange={(e) => setF({ ...f, publicado: e.target.checked })} /> Publicar en el catálogo
            </label>
            <label className="check">
              <input type="checkbox" checked={f.destacado} onChange={(e) => setF({ ...f, destacado: e.target.checked })} /> Destacado
            </label>
            <label className="check">
              <input type="checkbox" checked={f.novedad} onChange={(e) => setF({ ...f, novedad: e.target.checked })} /> Novedad
            </label>
            <label className="campo">
              <span>Temporada</span>
              <input value={f.temporada ?? ''} placeholder="Ej.: Navidad 2026" onChange={(e) => setF({ ...f, temporada: e.target.value })} />
            </label>
            <div className="campo ancho">
              <span>Colecciones</span>
              {cols && cols.length ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
                  {cols.map((c) => (
                    <label key={c.id} className="check">
                      <input
                        type="checkbox"
                        checked={f.colecciones.includes(c.id)}
                        onChange={(e) => setF({ ...f, colecciones: e.target.checked ? [...f.colecciones, c.id] : f.colecciones.filter((x) => x !== c.id) })}
                      />{' '}
                      {c.nombre}
                      {c.activa ? '' : ' (inactiva)'}
                    </label>
                  ))}
                </div>
              ) : (
                <small className="tenue">
                  Sin colecciones. Créelas en <Link to="/catalogo-digital">Catálogo Digital</Link>.
                </small>
              )}
            </div>
          </div>
          <div className="acciones">
            <button
              className="primario"
              disabled={ocupado || !cambiado}
              onClick={() =>
                ejecutar(() => api('PUT', `/api/productos/${encodeURIComponent(codigo)}/catalogo`, { publicado: f.publicado, destacado: f.destacado, novedad: f.novedad, temporada: f.temporada || null, colecciones: f.colecciones, nombre_comercial: f.nombre_comercial?.trim() || null }), 'Catálogo guardado.')
                  .then(recargar)
                  .catch(() => {})
              }
            >
              Guardar catálogo
            </button>
            <button onClick={() => copiarEnlace(enlace, avisar)}>Copiar enlace del artículo</button>
            <a className="boton" href={`/catalogo/p/${encodeURIComponent(codigo)}`} target="_blank" rel="noreferrer">
              Ver como cliente
            </a>
          </div>
          <p className="tenue">
            <small>
              La descripción comercial, el material y la categoría se editan en la ficha. El precio es el precio final vigente y la disponibilidad sale del inventario. Las fotos que se ven son las marcadas «Visible en el catálogo».
            </small>
          </p>
        </>
      )}
    </div>
  );
}
