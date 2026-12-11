import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { descargar } from './Inventario';
import { Cabecera, Cargando, Chip, ESTADO_CONEXION, ESTADO_OP, fechaHora, rd, useAccion, useAviso, useDatos } from '../util';

interface Conexion {
  sistema: string;
  nombre: string;
  estado: string;
  detalle: string;
  error: string | null;
  cuenta: Record<string, any> | null;
  archivo?: any;
  ultima_prueba: string | null;
  ultima_sincronizacion: string | null;
  operaciones: string[];
  manuales: string[];
  automatico?: boolean;
  url_plantilla?: string | null;
  ops: Record<string, number>;
}
interface Operacion {
  id: string;
  clave_idempotencia: string;
  sistema: string;
  tipo: string;
  entidad: string | null;
  entidad_id: string | null;
  estado: string;
  intentos: number;
  error: string | null;
  vista_previa: any;
  resultado: any;
  creado_en: string;
  actualizado_en: string;
}

const SISTEMAS: Record<string, string> = { whatalo: 'WhatAlo', invoice_manager: 'Invoice Manager', excel: 'Excel', onedrive: 'OneDrive', google_drive: 'Google Drive' };
const TIPOS_OP: Record<string, string> = {
  crear_producto: 'Crear producto en la tienda',
  actualizar_producto: 'Actualizar producto en la tienda',
  actualizar_existencia: 'Fijar existencia en la tienda',
  registrar_compra: 'Registrar compra en Invoice Manager',
  cargar_productos: 'Cargar archivo de productos en Invoice Manager',
  anotar_precio_aprobado: 'Anotar precio aprobado en el Excel',
  exportacion_precios: 'Lista de precios generada para el Excel',
};

export default function Conexiones() {
  const [params, setParams] = useSearchParams();
  const avisar = useAviso();
  const { datos, error, recargar } = useDatos(() => api<Conexion[]>('GET', '/api/conexiones'));
  useEffect(() => {
    if (params.get('ok')) avisar('Autorización completada.');
    if (params.get('error')) avisar(params.get('error')!, true);
    if (params.get('ok') || params.get('error')) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!datos) return <Cargando error={error} />;
  return (
    <>
      <Cabecera ojo="Integraciones" titulo="Conexiones" />
      <div className="rejilla k2">
        {datos.map((c) => (
          <TarjetaConexion key={c.sistema} c={c} alCambiar={recargar} />
        ))}
      </div>
      {datos.find((c) => c.sistema === 'whatalo')?.estado !== 'no_configurado' && <PanelWhatalo c={datos.find((c) => c.sistema === 'whatalo')!} alCambiar={recargar} />}
      <RegistroOperaciones alCambiar={recargar} />
    </>
  );
}

function TarjetaConexion({ c, alCambiar }: { c: Conexion; alCambiar: () => void }) {
  const { ocupado, ejecutar } = useAccion();
  const [q, setQ] = useState('Inventario LUNETT');
  const [encontrados, setEncontrados] = useState<any[] | null>(null);
  const [carpeta, setCarpeta] = useState('');
  const oauth = c.sistema === 'onedrive' || c.sistema === 'google_drive';
  return (
    <div className="tarjeta" id={c.sistema}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
        <h3>{c.nombre}</h3>
        <Chip mapa={ESTADO_CONEXION} valor={c.estado} />
      </div>
      <p className="tenue" style={{ fontSize: '0.88rem', wordBreak: 'break-word' }}>
        {c.detalle}
      </p>
      {c.error && <div className="aviso bloqueo">{c.error}</div>}
      {c.cuenta && (
        <p style={{ fontSize: '0.88rem' }}>
          {Object.entries(c.cuenta)
            .filter(([, v]) => v !== null && typeof v !== 'object')
            .map(([k, v]) => (
              <span key={k} style={{ marginRight: 12 }}>
                <span className="tenue">{k.replace(/_/g, ' ')}:</span> {String(v)}
              </span>
            ))}
        </p>
      )}
      <p style={{ fontSize: '0.82rem' }} className="tenue">
        Última prueba: {fechaHora(c.ultima_prueba)} · Última sincronización: {fechaHora(c.ultima_sincronizacion)}
      </p>
      <details>
        <summary>Operaciones disponibles{c.manuales.length ? ' y pasos manuales' : ''}</summary>
        <ul style={{ fontSize: '0.88rem' }}>
          {c.operaciones.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
        {c.manuales.length > 0 && (
          <>
            <strong style={{ fontSize: '0.85rem' }}>Siguen siendo manuales:</strong>
            <ul style={{ fontSize: '0.88rem' }}>
              {c.manuales.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          </>
        )}
      </details>
      {Object.keys(c.ops).length > 0 && (
        <p style={{ fontSize: '0.82rem' }}>
          {Object.entries(c.ops).map(([e, n]) => (
            <span key={e} style={{ marginRight: 6 }}>
              <Chip mapa={ESTADO_OP} valor={e} /> {n}
            </span>
          ))}
        </p>
      )}
      <div className="acciones">
        {['whatalo', 'extraccion'].includes(c.sistema) && c.estado !== 'no_configurado' && (
          <button disabled={ocupado} onClick={() => ejecutar(() => api('POST', `/api/conexiones/${c.sistema}/probar`), 'Conexión correcta.').then(alCambiar, alCambiar)}>
            Probar conexión
          </button>
        )}
        {oauth && c.estado !== 'no_configurado' && (
          <>
            <a className="boton primario" href={`/api/oauth/${c.sistema}/iniciar`}>
              {c.estado === 'conectado' ? 'Volver a autorizar' : 'Autorizar acceso'}
            </a>
            {c.estado !== 'requiere_autorizacion' && (
              <>
                <button disabled={ocupado} onClick={() => ejecutar(() => api('POST', `/api/conexiones/${c.sistema}/probar`), 'Conexión correcta.').then(alCambiar, alCambiar)}>
                  Probar
                </button>
                <button className="peligro" disabled={ocupado} onClick={() => confirm('¿Desconectar y borrar los permisos guardados?') && ejecutar(() => api('POST', `/api/oauth/${c.sistema}/desconectar`), 'Desconectado.').then(alCambiar, () => {})}>
                  Desconectar
                </button>
              </>
            )}
          </>
        )}
        {c.sistema === 'invoice_manager' && (
          <Link className="boton" to="/inventario">
            Importar / exportar archivos
          </Link>
        )}
      </div>

      {c.sistema === 'onedrive' && c.estado === 'conectado' && (
        <div style={{ marginTop: 14 }}>
          {c.archivo ? (
            <p style={{ fontSize: '0.88rem' }}>
              Archivo vigilado: <strong>{c.archivo.nombre}</strong>
            </p>
          ) : (
            <p className="tenue">Elija el archivo del inventario.</p>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} />
            <button disabled={ocupado} onClick={async () => setEncontrados((await ejecutar(() => api('GET', `/api/onedrive/buscar?q=${encodeURIComponent(q)}`)).catch(() => null)) ?? null)}>
              Buscar
            </button>
          </div>
          {encontrados?.map((f) => (
            <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', gap: 8 }}>
              <span>
                {f.nombre} <small className="tenue">{fechaHora(f.modificado)}</small>
              </span>
              <button className="mini" onClick={() => ejecutar(() => api('POST', '/api/onedrive/archivo', { drive_id: f.drive_id, item_id: f.id, nombre: f.nombre }), 'Archivo elegido.').then(alCambiar, () => {})}>
                Usar este
              </button>
            </div>
          ))}
          {c.archivo && (
            <div className="acciones">
              <button
                className="primario"
                disabled={ocupado}
                onClick={async () => {
                  const r = await ejecutar(() => api<{ cambiado: boolean; importacion?: number }>('POST', '/api/onedrive/comprobar')).catch(() => undefined);
                  if (!r) return;
                  if (r.cambiado && r.importacion) window.location.assign(`/importaciones/${r.importacion}`);
                  else alert('El Excel no ha cambiado desde la última importación.');
                  alCambiar();
                }}
              >
                Comprobar cambios e importar
              </button>
            </div>
          )}
        </div>
      )}
      {c.sistema === 'google_drive' && c.estado === 'conectado' && (
        <div style={{ marginTop: 14 }}>
          <p style={{ fontSize: '0.88rem' }}>Carpeta de fotos: {c.archivo ? <code>{c.archivo}</code> : <span className="tenue">sin elegir</span>}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <input placeholder="Enlace o ID de la carpeta de Drive" value={carpeta} onChange={(e) => setCarpeta(e.target.value)} />
            <button disabled={ocupado || !carpeta} onClick={() => ejecutar(() => api('PUT', '/api/google-drive/carpeta', { carpeta }), 'Carpeta guardada.').then(alCambiar, () => {})}>
              Guardar
            </button>
          </div>
          <p>
            <Link to="/fotos">Importar fotos desde Drive →</Link>
          </p>
        </div>
      )}
    </div>
  );
}

function PanelWhatalo({ c, alCambiar }: { c: Conexion; alCambiar: () => void }) {
  const { datos, recargar } = useDatos(() => api<{ productos: any[]; categorias: any[]; sugerencias: any[] }>('GET', '/api/whatalo/catalogo'));
  const { ocupado, ejecutar } = useAccion();
  const [propuestas, setPropuestas] = useState<any[] | null>(null);
  const [codigos, setCodigos] = useState<Record<string, string>>({});
  const [buscar, setBuscar] = useState('');
  const b = buscar.toLowerCase();
  return (
    <div className="tarjeta" id="whatalo">
      <h2>Tienda WhatAlo — www.lunettstudio.com</h2>
      <p className="tenue">Se trabaja sobre la tienda existente: no se crea otra tienda ni se reemplaza la página. Los productos y URL actuales se conservan; primero se vinculan con su código Lunett.</p>
      <div className="acciones">
        <button
          disabled={ocupado}
          onClick={() =>
            ejecutar(() => api('POST', '/api/whatalo/catalogo'), 'Catálogo leído (solo lectura).')
              .then(() => {
                recargar();
                alCambiar();
              })
              .catch(() => {})
          }
        >
          1. Leer productos y categorías
        </button>
        <button className="primario" disabled={ocupado} onClick={async () => setPropuestas((await ejecutar(() => api<any[]>('POST', '/api/whatalo/proponer', {})).catch(() => null)) ?? null)}>
          2. Preparar cambios (vista previa)
        </button>
        <button disabled={ocupado} onClick={() => ejecutar(() => api('POST', '/api/whatalo/proponer-existencias'), 'Existencias propuestas: revíselas en el registro de operaciones.').then(alCambiar, () => {})}>
          Proponer existencias desde Invoice Manager
        </button>
      </div>
      <div className="campos" style={{ marginTop: 14 }}>
        <label className="campo ancho">
          <span>Plantilla de URL de producto (verificar con un enlace real de la tienda)</span>
          <UrlPlantilla valor={c.url_plantilla ?? ''} alGuardar={alCambiar} />
        </label>
        <label className="check ancho">
          <input type="checkbox" checked={!!c.automatico} onChange={(e) => ejecutar(() => api('PUT', '/api/whatalo/ajustes', { automatico: e.target.checked }), 'Ajuste guardado.').then(alCambiar, () => {})} />
          Aprobar automáticamente los cambios de productos con ficha aprobada (sin esta opción, cada cambio espera su aprobación)
        </label>
      </div>

      {propuestas && (
        <>
          <h3 style={{ marginTop: 18 }}>Vista previa de cambios</h3>
          <div className="tabla-contenedor">
            <table>
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Acción</th>
                  <th>Cambios</th>
                  <th>Notas</th>
                </tr>
              </thead>
              <tbody>
                {propuestas.map((p) => (
                  <tr key={p.codigo}>
                    <td>{p.codigo}</td>
                    <td>{p.tipo ? TIPOS_OP[p.tipo] : <span className="tenue">Sin cambios</span>}</td>
                    <td style={{ fontSize: '0.82rem' }}>{p.cambios ? <Cambios c={p.cambios} /> : p.motivo}</td>
                    <td style={{ fontSize: '0.82rem' }}>{p.notas?.join(' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tenue">
            <small>Las operaciones propuestas aparecen abajo en el registro para aprobarlas una a una.</small>
          </p>
        </>
      )}

      {datos && datos.productos.length > 0 && (
        <>
          <h3 style={{ marginTop: 18 }}>
            Productos de la tienda ({datos.productos.length}) · categorías: {datos.categorias.length}
          </h3>
          {datos.sugerencias.length > 0 && <div className="aviso info">{datos.sugerencias.length} producto(s) de la tienda tienen SKU igual a un código Lunett: puede vincularlos con un clic.</div>}
          <input placeholder="Filtrar…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ margin: '8px 0' }} />
          <div className="tabla-contenedor" style={{ maxHeight: 420 }}>
            <table>
              <thead>
                <tr>
                  <th>Producto en la tienda</th>
                  <th>SKU</th>
                  <th className="num">Precio</th>
                  <th className="num">Stock</th>
                  <th>Código Lunett</th>
                </tr>
              </thead>
              <tbody>
                {datos.productos
                  .filter((p) => !b || `${p.nombre} ${p.sku ?? ''} ${p.producto_codigo ?? ''}`.toLowerCase().includes(b))
                  .map((p) => {
                    const sug = datos.sugerencias.find((s) => s.id === p.id);
                    return (
                      <tr key={p.id}>
                        <td>
                          {p.nombre} {!p.activo && <span className="chip">Inactivo</span>}
                          {p.url && (
                            <div>
                              <a href={p.url} target="_blank" rel="noreferrer" style={{ fontSize: '0.8rem' }}>
                                {p.url}
                              </a>
                            </div>
                          )}
                        </td>
                        <td>{p.sku ?? '—'}</td>
                        <td className="num">{p.precio != null ? rd(Math.round(Number(p.precio) * 100)) : '—'}</td>
                        <td className="num">{p.stock ?? '—'}</td>
                        <td>
                          {p.producto_codigo ? (
                            <span>
                              <Link to={`/productos/${encodeURIComponent(p.producto_codigo)}`}>{p.producto_codigo}</Link>{' '}
                              <button className="mini" onClick={() => confirm('¿Quitar el vínculo? El producto de la tienda no se modifica.') && ejecutar(() => api('POST', '/api/whatalo/desvincular', { codigo: p.producto_codigo })).then(recargar, () => {})}>
                                Desvincular
                              </button>
                            </span>
                          ) : (
                            <div style={{ display: 'flex', gap: 4 }}>
                              <input value={codigos[p.id] ?? sug?.codigo ?? ''} placeholder="Código" onChange={(e) => setCodigos({ ...codigos, [p.id]: e.target.value.toUpperCase() })} style={{ width: 110, minHeight: 32 }} />
                              <button
                                className="mini"
                                disabled={!(codigos[p.id] ?? sug?.codigo)}
                                onClick={() => ejecutar(() => api('POST', '/api/whatalo/vincular', { codigo: codigos[p.id] ?? sug?.codigo, id_externo: p.id }), 'Vinculado.').then(recargar, () => {})}
                              >
                                Vincular
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function UrlPlantilla({ valor, alGuardar }: { valor: string; alGuardar: () => void }) {
  const [v, setV] = useState(valor);
  const { ejecutar } = useAccion();
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      <input value={v} placeholder="https://www.lunettstudio.com/…/{slug}" onChange={(e) => setV(e.target.value)} />
      <button className="mini" onClick={() => ejecutar(() => api('PUT', '/api/whatalo/ajustes', { url_plantilla: v || null }), 'Plantilla guardada.').then(alGuardar, () => {})}>
        Guardar
      </button>
    </div>
  );
}

function Cambios({ c }: { c: any }) {
  return (
    <>
      {Object.entries(c).map(([k, v]: [string, any]) => (
        <div key={k}>
          <span className="tenue">{k}:</span>{' '}
          {v && typeof v === 'object' && 'antes' in v ? (
            <>
              <s className="tenue">{String(v.antes ?? '—').slice(0, 60)}</s> → {String(v.despues ?? '—').slice(0, 80)}
            </>
          ) : typeof v === 'object' ? (
            JSON.stringify(v).slice(0, 120)
          ) : (
            String(v).slice(0, 120)
          )}
        </div>
      ))}
    </>
  );
}

function RegistroOperaciones({ alCambiar }: { alCambiar: () => void }) {
  const [sistema, setSistema] = useState('');
  const [estado, setEstado] = useState('');
  const { datos, error, recargar } = useDatos(() => {
    const q = new URLSearchParams();
    if (sistema) q.set('sistema', sistema);
    if (estado) q.set('estado', estado);
    return api<Operacion[]>('GET', `/api/sync/operaciones?${q}`);
  }, [sistema, estado]);
  const { ocupado, ejecutar } = useAccion();
  const hecho = () => {
    recargar();
    alCambiar();
  };
  const accion = (url: string, cuerpo?: unknown, msg?: string) => ejecutar(() => api('POST', url, cuerpo), msg).then(hecho, hecho);
  return (
    <div className="tarjeta">
      <h2>Registro de operaciones de sincronización</h2>
      <p className="tenue">Cada operación tiene un identificador único: repetirla no duplica productos, compras ni movimientos. Solo se reintentan las fallidas; las inciertas se comprueban en el destino antes de repetirse.</p>
      <div className="filtros">
        <select value={sistema} onChange={(e) => setSistema(e.target.value)} style={{ width: 180 }}>
          <option value="">Todos los sistemas</option>
          {Object.entries(SISTEMAS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select value={estado} onChange={(e) => setEstado(e.target.value)} style={{ width: 200 }}>
          <option value="">Todos los estados</option>
          {Object.entries(ESTADO_OP).map(([k, [t]]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </select>
        <button className="mini" disabled={ocupado} onClick={() => accion('/api/sync/whatalo/reintentar', undefined, 'Reintento terminado.')}>
          Reintentar fallidas de WhatAlo
        </button>
        <button className="mini" disabled={ocupado} onClick={() => accion('/api/sync/whatalo/ejecutar-aprobadas', undefined, 'Operaciones aprobadas ejecutadas.')}>
          Ejecutar aprobadas en cola
        </button>
        <button className="mini" disabled={ocupado} onClick={async () => {
          const r = await ejecutar(() => api<{ documento: string; precios: number }>('POST', '/api/excel/exportar-precios')).catch(() => undefined);
          if (r) {
            descargar(r.documento);
          }
        }}>
          Descargar precios pendientes para el Excel
        </button>
      </div>
      {!datos ? (
        <Cargando error={error} />
      ) : datos.length === 0 ? (
        <div className="vacio">No hay operaciones.</div>
      ) : (
        <div className="tabla-contenedor" style={{ maxHeight: '70vh' }}>
          <table>
            <thead>
              <tr>
                <th>Operación</th>
                <th>Detalle</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {datos.map((o) => (
                <tr key={o.id}>
                  <td style={{ minWidth: 180 }}>
                    <strong>{TIPOS_OP[o.tipo] ?? o.tipo}</strong>
                    <div className="tenue" style={{ fontSize: '0.78rem' }}>
                      {SISTEMAS[o.sistema]} · {o.entidad === 'compra' ? <Link to={`/compras/${o.entidad_id}`}>compra #{o.entidad_id}</Link> : o.entidad === 'producto' ? <Link to={`/productos/${encodeURIComponent(o.entidad_id ?? '')}`}>{o.entidad_id}</Link> : o.entidad_id}
                      <br />
                      {fechaHora(o.actualizado_en)} · intentos: {o.intentos}
                      <br />
                      <code title={o.clave_idempotencia}>{o.id.slice(0, 8)}</code>
                    </div>
                  </td>
                  <td style={{ fontSize: '0.82rem', maxWidth: 420 }}>
                    {o.vista_previa && <VistaPrevia v={o.vista_previa} />}
                    {o.error && <div className="aviso bloqueo" style={{ margin: '4px 0' }}>{o.error}</div>}
                    {o.resultado && (
                      <details>
                        <summary>Resultado</summary>
                        <code style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(o.resultado, null, 1)}</code>
                      </details>
                    )}
                  </td>
                  <td>
                    <Chip mapa={ESTADO_OP} valor={o.estado} />
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {o.estado === 'requiere_aprobacion' && (
                        <button className="mini primario" disabled={ocupado} onClick={() => accion(`/api/sync/operaciones/${o.id}/aprobar`, undefined, 'Operación aprobada y ejecutada.')}>
                          Aprobar y ejecutar
                        </button>
                      )}
                      {o.estado === 'pendiente' && (
                        <button className="mini" disabled={ocupado} onClick={() => accion(`/api/sync/operaciones/${o.id}/ejecutar`)}>
                          Ejecutar
                        </button>
                      )}
                      {(o.estado === 'fallida' || o.estado === 'incierta') && (
                        <button className="mini" disabled={ocupado} onClick={() => accion(`/api/sync/operaciones/${o.id}/ejecutar`, undefined, 'Reintento terminado.')}>
                          {o.estado === 'incierta' ? 'Comprobar y reintentar' : 'Reintentar'}
                        </button>
                      )}
                      {o.estado === 'conflicto' && (
                        <button className="mini peligro" disabled={ocupado} onClick={() => confirm('Se sobrescribirán los cambios hechos en el destino. ¿Continuar?') && accion(`/api/sync/operaciones/${o.id}/conflicto`, { accion: 'forzar' })}>
                          Aplicar de todas formas
                        </button>
                      )}
                      {o.estado === 'pendiente_manual' && (
                        <button
                          className="mini primario"
                          disabled={ocupado}
                          onClick={() => {
                            const nota = prompt(o.tipo === 'registrar_compra' ? 'Hecho. Número de la factura de compra que generó Invoice Manager (ej.: PUR53):' : 'Nota (opcional):');
                            if (nota === null) return;
                            accion(`/api/sync/operaciones/${o.id}/manual`, { nota: nota || null }, 'Paso marcado como hecho.');
                          }}
                        >
                          Marcar como hecho
                        </button>
                      )}
                      {['requiere_aprobacion', 'pendiente', 'fallida', 'conflicto', 'pendiente_manual', 'incierta'].includes(o.estado) && (
                        <button className="mini" disabled={ocupado} onClick={() => accion(o.estado === 'conflicto' ? `/api/sync/operaciones/${o.id}/conflicto` : `/api/sync/operaciones/${o.id}/cancelar`, o.estado === 'conflicto' ? { accion: 'cancelar' } : undefined, 'Operación cancelada.')}>
                          Cancelar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function VistaPrevia({ v }: { v: any }) {
  const centavos = (k: string) => k.endsWith('_cent');
  return (
    <div>
      {Object.entries(v)
        .filter(([, x]) => x !== null && x !== undefined)
        .slice(0, 10)
        .map(([k, x]: [string, any]) => (
          <div key={k}>
            <span className="tenue">{k.replace(/_cent$/, '').replace(/_/g, ' ')}:</span>{' '}
            {centavos(k) && typeof x === 'number' ? rd(x) : typeof x === 'object' ? JSON.stringify(x).slice(0, 160) : String(x).slice(0, 160)}
          </div>
        ))}
    </div>
  );
}
