import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, subir } from '../api';
import { Cabecera, Cargando, fechaHora, rd, useAccion, useAviso, useDatos } from '../util';

interface ProductoAdmin {
  codigo: string;
  nombre: string | null;
  nombre_comercial: string | null;
  categoria: string | null;
  categoria_sugerida: string | null;
  material: string | null;
  estado: string;
  publicado: boolean;
  destacado: boolean;
  novedad: boolean;
  temporada: string | null;
  colecciones: string[];
  precio_cent: number | null;
  precio_estado: string;
  cantidad: number | null;
  fotos_visibles: number;
  fotos_total: number;
  tiene_descripcion: boolean;
  visible: boolean;
  motivos: string[];
}
interface Coleccion {
  id: number;
  nombre: string;
  slug: string;
  descripcion: string | null;
  activa: number;
  orden: number;
  productos: number;
  portada_documento: string | null;
}
interface EstadoExistencias {
  fuente: 'lunett' | 'invoice_manager' | null;
  fecha_existencias: string | null;
  ultima_importacion: { fecha_corte: string; aplicada_en: string | null; archivo_nombre: string } | null;
  dias_sin_actualizar: number | null;
  alerta_dias: number;
  alerta: boolean;
}
interface Datos {
  config: {
    habilitado: boolean;
    whatsapp: string | null;
    fuente_existencias: 'lunett' | 'invoice_manager' | null;
    titulo: string;
    logo: string | null;
    instagram: string | null;
    sitio_web: string | null;
    alerta_dias: number;
  };
  enlace_base: string | null;
  existencias: EstadoExistencias;
  productos: ProductoAdmin[];
  colecciones: Coleccion[];
  categorias: { nombre: string; slug: string }[];
}

const FILTROS: [string, string, (p: ProductoAdmin) => boolean][] = [
  ['visibles', 'Visibles para clientes', (p) => p.visible],
  ['publicados', 'Publicados', (p) => p.publicado],
  ['no_publicados', 'No publicados', (p) => !p.publicado],
  ['sin_fotos', 'Pendientes de fotos', (p) => p.fotos_visibles === 0],
  ['sin_descripcion', 'Pendientes de descripción', (p) => !p.tiene_descripcion],
  ['sin_categoria', 'Sin categoría', (p) => !p.categoria],
  ['sin_precio', 'Sin precio final', (p) => p.precio_cent === null],
  ['agotados', 'Agotados', (p) => p.cantidad !== null && p.cantidad <= 0],
  ['todos', 'Todos', () => true],
];

/** Copia un enlace; si el navegador no lo permite, lo muestra para copiarlo a mano. */
export async function copiarEnlace(url: string, avisar: (t: string) => void) {
  try {
    await navigator.clipboard.writeText(url);
    avisar('Enlace copiado.');
  } catch {
    window.prompt('Copie el enlace:', url);
  }
}

/** Dirección pública del catálogo: la de APP_URL_PUBLICA; si no está configurada, la de esta página. */
export const baseCatalogo = (d?: { enlace_base: string | null } | null) => d?.enlace_base ?? `${location.origin}/catalogo`;
const esLocal = () => /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);

export default function CatalogoDigital() {
  const { datos: d, error, recargar } = useDatos(() => api<Datos>('GET', '/api/catalogo-digital'));
  const { ocupado, ejecutar } = useAccion();
  const avisar = useAviso();
  const [filtro, setFiltro] = useState('publicados');
  const [buscar, setBuscar] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [conf, setConf] = useState<Record<string, string> | null>(null);
  const [nuevaCat, setNuevaCat] = useState('');
  const [nuevaCol, setNuevaCol] = useState('');
  const logo = useRef<HTMLInputElement>(null);

  const lista = useMemo(() => {
    if (!d) return [];
    const f = FILTROS.find((x) => x[0] === filtro)![2];
    const b = buscar.trim().toLowerCase();
    return d.productos.filter((p) => f(p) && (!b || [p.codigo, p.nombre, p.nombre_comercial, p.categoria, p.material].some((x) => x?.toLowerCase().includes(b))));
  }, [d, filtro, buscar]);

  if (!d) return <Cargando error={error} />;
  const base = baseCatalogo(d);
  const c = d.config;
  const ex = d.existencias;
  const conteo = (k: string) => d.productos.filter(FILTROS.find((x) => x[0] === k)![2]).length;
  const config = (b: Record<string, unknown>, msg = 'Configuración guardada.') => ejecutar(() => api('PUT', '/api/catalogo-digital/config', b), msg).then(recargar);
  const publicar = (codigos: string[], v: boolean) =>
    ejecutar(() => api('POST', '/api/catalogo-digital/publicar', { codigos, publicar: v }), v ? 'Publicados.' : 'Ocultados.')
      .then(() => {
        setSel(new Set());
        recargar();
      })
      .catch(() => {});
  const cambiarCategoria = async (codigos: string[], categoria: string | null) => {
    if (!codigos.length) return;
    if (!confirm(`¿Poner la categoría «${categoria ?? 'sin categoría'}» a ${codigos.length} artículo(s)?`)) return;
    await ejecutar(() => api('POST', '/api/catalogo-digital/categoria', { codigos, categoria }), 'Categoría actualizada.').catch(() => {});
    setSel(new Set());
    recargar();
  };
  const aplicarSugeridas = async () => {
    const grupos = new Map<string, string[]>();
    for (const p of d.productos) if (sel.has(p.codigo) && !p.categoria && p.categoria_sugerida) grupos.set(p.categoria_sugerida, [...(grupos.get(p.categoria_sugerida) ?? []), p.codigo]);
    if (!grupos.size) return avisar('Los seleccionados no tienen una categoría sugerida (o ya tienen categoría).', true);
    const resumen = [...grupos.entries()].map(([k, v]) => `${k}: ${v.length}`).join('\n');
    if (!confirm(`Se guardarán estas categorías sugeridas (solo en artículos sin categoría):\n\n${resumen}\n\n¿Continuar?`)) return;
    for (const [cat, codigos] of grupos) await ejecutar(() => api('POST', '/api/catalogo-digital/categoria', { codigos, categoria: cat })).catch(() => {});
    avisar('Categorías sugeridas guardadas.');
    setSel(new Set());
    recargar();
  };
  const todosSel = lista.length > 0 && lista.every((p) => sel.has(p.codigo));
  const v = (k: keyof Datos['config']) => conf?.[k] ?? String(c[k] ?? '');

  return (
    <>
      <Cabecera ojo="Catálogo" titulo="Catálogo Digital">
        <span className={`chip ${c.habilitado ? 'verde' : 'ambar'}`}>{c.habilitado ? 'Abierto a clientes' : 'Cerrado (solo vista previa)'}</span>
        <a className="boton primario" href="/catalogo" target="_blank" rel="noreferrer">
          Ver como cliente
        </a>
      </Cabecera>

      {ex.alerta && (
        <div className="aviso alerta siguiente-paso">
          <span>
            <strong>Existencias desactualizadas.</strong>{' '}
            {ex.dias_sin_actualizar === null
              ? 'Todavía no hay existencias importadas de la fuente elegida: el catálogo mostrará todo como agotado.'
              : `La última actualización fue hace ${ex.dias_sin_actualizar} día(s) (aviso a partir de ${ex.alerta_dias}).`}
          </span>
          {ex.fuente === 'invoice_manager' && (
            <Link className="boton" to="/inventario">
              Importar existencias
            </Link>
          )}
        </div>
      )}
      {!d.enlace_base && esLocal() && (
        <div className="aviso alerta">Está viendo la aplicación en un equipo local: los enlaces copiados usarían «localhost». En Railway se usa la dirección pública; configure APP_URL_PUBLICA para fijarla.</div>
      )}

      <div className="rejilla k2">
        <div className="tarjeta">
          <h2>Enlace del catálogo</h2>
          <p style={{ wordBreak: 'break-all' }}>
            <a href="/catalogo" target="_blank" rel="noreferrer">
              {base}
            </a>
          </p>
          <div className="acciones">
            <button onClick={() => copiarEnlace(base, avisar)}>Copiar enlace</button>
            <a className="boton" href={`https://wa.me/?text=${encodeURIComponent(base)}`} target="_blank" rel="noreferrer">
              Compartir por WhatsApp
            </a>
          </div>
          {!c.habilitado && <p className="tenue">Mientras esté cerrado, solo usted (con su sesión iniciada) puede verlo. Los clientes ven «El catálogo no está disponible por ahora».</p>}
          <h3 style={{ marginTop: 18 }}>Logotipo</h3>
          {c.logo ? (
            <div style={{ background: '#fff', border: '1px solid var(--linea)', padding: 14, display: 'inline-block' }}>
              <img src={`${c.logo}?v=${Date.now() % 100000}`} alt="Logotipo del catálogo" style={{ maxHeight: 60, maxWidth: 240, display: 'block' }} />
            </div>
          ) : (
            <div className="aviso alerta">Falta el logotipo original de Lunett. Súbalo en PNG o WebP (con fondo transparente si lo tiene). Reemplaza la palabra «Catálogo» en el encabezado y se muestra tal cual: sin recortar, recolorear ni cambiar proporciones.</div>
          )}
          <div className="acciones">
            <button disabled={ocupado} onClick={() => logo.current?.click()}>
              {c.logo ? 'Cambiar logotipo' : 'Subir logotipo'}
            </button>
            {c.logo && (
              <button className="peligro" disabled={ocupado} onClick={() => confirm('¿Quitar el logotipo del catálogo?') && ejecutar(() => api('DELETE', '/api/catalogo-digital/logo'), 'Logotipo quitado.').then(recargar).catch(() => {})}>
                Quitar
              </button>
            )}
            <input
              ref={logo}
              type="file"
              hidden
              accept="image/png,image/webp,image/jpeg"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) await ejecutar(() => subir('/api/catalogo-digital/logo', [f]), 'Logotipo guardado.').then(recargar).catch(() => {});
              }}
            />
          </div>
        </div>

        <div className="tarjeta">
          <h2>Configuración</h2>
          <div className="campos">
            <label className="campo">
              <span>WhatsApp comercial (con código de país)</span>
              <input inputMode="tel" placeholder="1 809 555 0100" value={v('whatsapp')} onChange={(e) => setConf({ ...conf, whatsapp: e.target.value })} />
            </label>
            <label className="campo">
              <span>Instagram</span>
              <input placeholder="@lunettstudio" value={v('instagram')} onChange={(e) => setConf({ ...conf, instagram: e.target.value })} />
            </label>
            <label className="campo">
              <span>Sitio web</span>
              <input placeholder="www.lunettstudio.com" value={v('sitio_web')} onChange={(e) => setConf({ ...conf, sitio_web: e.target.value })} />
            </label>
            <label className="campo">
              <span>Avisar si las existencias no se actualizan en (días)</span>
              <input inputMode="numeric" value={v('alerta_dias')} onChange={(e) => setConf({ ...conf, alerta_dias: e.target.value.replace(/\D/g, '') })} />
            </label>
          </div>
          <div className="acciones">
            <button
              className="primario"
              disabled={ocupado || !conf}
              onClick={() =>
                config(
                  Object.fromEntries(
                    Object.entries(conf ?? {}).map(([k, x]) => [k, k === 'alerta_dias' ? Number(x) || 7 : x.trim() || null]),
                  ),
                )
                  .then(() => setConf(null))
                  .catch(() => {})
              }
            >
              Guardar
            </button>
            <small className="tenue">Instagram, WhatsApp y el sitio web aparecen en el pie del catálogo.</small>
          </div>
          <fieldset className="opciones-fuente">
            <legend>¿De dónde salen las existencias del catálogo?</legend>
            <label className="check">
              <input type="radio" name="fuente" checked={c.fuente_existencias === 'invoice_manager'} onChange={() => config({ fuente_existencias: 'invoice_manager' }).catch(() => {})} />
              <span>
                <strong>Existencias de Invoice Manager</strong>: el último archivo importado en «Inventario y ventas». Refleja las ventas registradas en Invoice Manager; se actualiza cada vez que importa un archivo nuevo.
              </span>
            </label>
            <label className="check">
              <input type="radio" name="fuente" checked={c.fuente_existencias === 'lunett'} onChange={() => config({ fuente_existencias: 'lunett' }).catch(() => {})} />
              <span>
                <strong>Inventario de Lunett Gestión</strong>: inventario inicial + compras confirmadas + ajustes. Las ventas de Invoice Manager <em>no</em> se descuentan solas.
              </span>
            </label>
            <div className="tenue" style={{ fontSize: '0.85rem' }}>
              {ex.fuente === 'invoice_manager' ? (
                ex.ultima_importacion ? (
                  <>
                    Última importación: <strong>{fechaHora(ex.ultima_importacion.aplicada_en)}</strong> · corte del archivo {fechaHora(ex.ultima_importacion.fecha_corte)} · {ex.ultima_importacion.archivo_nombre}
                  </>
                ) : (
                  <strong>Sin existencias importadas todavía.</strong>
                )
              ) : ex.fuente === 'lunett' ? (
                <>Último movimiento de inventario: {fechaHora(ex.fecha_existencias) || 'sin movimientos'}</>
              ) : (
                <strong>Elija una fuente para poder abrir el catálogo.</strong>
              )}
            </div>
          </fieldset>
          <div className="acciones">
            {c.habilitado ? (
              <button className="peligro" disabled={ocupado} onClick={() => confirm('¿Cerrar el catálogo a los clientes?') && config({ habilitado: false }, 'Catálogo cerrado.').catch(() => {})}>
                Cerrar el catálogo a clientes
              </button>
            ) : (
              <button
                className="oro"
                disabled={ocupado}
                onClick={() =>
                  confirm(`¿Abrir el catálogo a los clientes?\n\nSe mostrarán ${conteo('visibles')} artículos. Revise antes la vista previa.`) && config({ habilitado: true }, 'Catálogo abierto a clientes.').catch(() => {})
                }
              >
                Abrir el catálogo a clientes
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="tarjeta">
        <h2>Artículos</h2>
        <p className="tenue">
          Un artículo se ve en el catálogo si está publicado, es para vender, tiene nombre, al menos una foto autorizada, precio final vigente y existencia. Precio, fotos, descripción y existencias salen del inventario y se actualizan solos.
        </p>
        <div className="filtros">
          {FILTROS.map(([k, t]) => (
            <button key={k} className={`mini ${filtro === k ? 'activo' : ''}`} onClick={() => setFiltro(k)}>
              {t} ({conteo(k)})
            </button>
          ))}
        </div>
        <div className="acciones">
          <input placeholder="Buscar código, nombre, categoría…" value={buscar} onChange={(e) => setBuscar(e.target.value)} style={{ maxWidth: 320 }} />
          <span className="tenue">{sel.size ? `${sel.size} seleccionados` : ''}</span>
          <button disabled={ocupado || !sel.size} onClick={() => publicar([...sel], true)}>
            Publicar
          </button>
          <button disabled={ocupado || !sel.size} onClick={() => publicar([...sel], false)}>
            Ocultar
          </button>
        </div>
        <div className="acciones" style={{ marginTop: 0 }}>
          <input list="categorias-existentes" placeholder="Categoría para los seleccionados" value={nuevaCat} onChange={(e) => setNuevaCat(e.target.value)} style={{ maxWidth: 280 }} />
          <datalist id="categorias-existentes">
            {d.categorias.map((x) => (
              <option key={x.slug} value={x.nombre} />
            ))}
          </datalist>
          <button disabled={ocupado || !sel.size || !nuevaCat.trim()} onClick={() => cambiarCategoria([...sel], nuevaCat.trim()).then(() => setNuevaCat(''))}>
            Cambiar categoría
          </button>
          <button disabled={ocupado || !sel.size} onClick={aplicarSugeridas} title="Solo para artículos sin categoría: usa la sugerida por el nombre">
            Aplicar categoría sugerida
          </button>
        </div>
        <div className="tabla-contenedor tabla-fija">
          <table>
            <thead>
              <tr>
                <th>
                  <input type="checkbox" aria-label="Seleccionar todos" checked={todosSel} onChange={(e) => setSel(e.target.checked ? new Set(lista.map((p) => p.codigo)) : new Set())} />
                </th>
                <th>Código</th>
                <th>Nombre (público / interno)</th>
                <th>Categoría</th>
                <th className="num">Precio final</th>
                <th className="num">Existencia</th>
                <th>Fotos visibles</th>
                <th>Estado en el catálogo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.slice(0, 500).map((p) => (
                <tr key={p.codigo}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Seleccionar ${p.codigo}`}
                      checked={sel.has(p.codigo)}
                      onChange={(e) =>
                        setSel((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(p.codigo);
                          else n.delete(p.codigo);
                          return n;
                        })
                      }
                    />
                  </td>
                  <td>{p.codigo}</td>
                  <td>
                    {p.nombre_comercial ? (
                      <>
                        <strong>{p.nombre_comercial}</strong>
                        <div className="tenue" style={{ fontSize: '0.78rem' }}>{p.nombre}</div>
                      </>
                    ) : (
                      p.nombre ?? <span className="chip ambar">Sin nombre</span>
                    )}
                  </td>
                  <td>{p.categoria ?? (p.categoria_sugerida ? <span className="tenue" title="Sugerida por el nombre; no está guardada">¿{p.categoria_sugerida}?</span> : '—')}</td>
                  <td className="num">{p.precio_cent !== null ? rd(p.precio_cent) : <span className="chip ambar">Sin precio</span>}</td>
                  <td className="num">{p.cantidad ?? '—'}</td>
                  <td>{p.fotos_visibles ? `${p.fotos_visibles} de ${p.fotos_total}` : <span className="chip ambar">{p.fotos_total ? `0 de ${p.fotos_total}` : 'Sin fotos'}</span>}</td>
                  <td>
                    {p.visible ? <span className="chip verde">Visible</span> : <span className="tenue" style={{ fontSize: '0.8rem' }}>{p.motivos.join(', ')}</span>}
                    {p.destacado && <span className="chip oro">Destacado</span>}
                    {p.novedad && <span className="chip azul">Novedad</span>}
                    {!p.tiene_descripcion && <span className="chip ambar">Sin descripción</span>}
                  </td>
                  <td>
                    <div className="acciones-fila">
                    <Link className="boton mini" to={`/productos/${encodeURIComponent(p.codigo)}#catalogo`}>
                      Editar
                    </Link>{' '}
                    {p.visible && (
                      <button className="mini" onClick={() => copiarEnlace(`${base}/p/${encodeURIComponent(p.codigo)}`, avisar)}>
                        Copiar enlace
                      </button>
                    )}{' '}
                    <button className="mini" disabled={ocupado} onClick={() => publicar([p.codigo], !p.publicado)}>
                      {p.publicado ? 'Ocultar' : 'Publicar'}
                    </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {lista.length > 500 && <p className="tenue">Se muestran los primeros 500; use la búsqueda para encontrar otros.</p>}
      </div>

      <div className="tarjeta">
        <h2>Colecciones</h2>
        <div className="acciones">
          <input placeholder="Nombre de la colección nueva" value={nuevaCol} onChange={(e) => setNuevaCol(e.target.value)} style={{ maxWidth: 280 }} />
          <button
            disabled={ocupado || !nuevaCol.trim()}
            onClick={() =>
              ejecutar(() => api('POST', '/api/colecciones', { nombre: nuevaCol, orden: d.colecciones.length + 1 }), 'Colección creada.')
                .then(() => {
                  setNuevaCol('');
                  recargar();
                })
                .catch(() => {})
            }
          >
            Crear colección
          </button>
        </div>
        {d.colecciones.length === 0 ? (
          <p className="tenue">Sin colecciones. Créelas aquí y asígnelas a cada artículo desde su ficha.</p>
        ) : (
          <div className="colecciones-admin">
            {d.colecciones.map((x) => (
              <EditorColeccion key={`${x.id}-${x.nombre}-${x.orden}-${x.activa}-${x.portada_documento}`} c={x} base={base} alGuardar={recargar} />
            ))}
          </div>
        )}
      </div>

      <div className="rejilla k2">
        <div className="tarjeta">
          <h2>Categorías</h2>
          <p className="tenue">Son las categorías de las fichas de producto. Corríjalas arriba, seleccionando artículos, o en cada ficha.</p>
          <ul className="lista-enlaces">
            {d.categorias.map((x) => (
              <li key={x.slug}>
                <span>{x.nombre}</span>
                <span>
                  <button className="mini" onClick={() => copiarEnlace(`${base}/categoria/${x.slug}`, avisar)}>
                    Copiar enlace
                  </button>{' '}
                  <a className="boton mini" href={`/catalogo/categoria/${x.slug}`} target="_blank" rel="noreferrer">
                    Ver
                  </a>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <EnlaceConFiltros d={d} base={base} />
      </div>
    </>
  );
}

function EditorColeccion({ c, base, alGuardar }: { c: Coleccion; base: string; alGuardar: () => void }) {
  const [f, setF] = useState({ nombre: c.nombre, descripcion: c.descripcion ?? '', orden: String(c.orden), activa: !!c.activa });
  const { ocupado, ejecutar } = useAccion();
  const avisar = useAviso();
  const portada = useRef<HTMLInputElement>(null);
  const cambiado = f.nombre !== c.nombre || f.descripcion !== (c.descripcion ?? '') || f.orden !== String(c.orden) || f.activa !== !!c.activa;
  return (
    <div className="coleccion-admin">
      <div className="campos">
        <label className="campo">
          <span>Nombre</span>
          <input value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} />
        </label>
        <label className="campo">
          <span>Orden</span>
          <input inputMode="numeric" value={f.orden} onChange={(e) => setF({ ...f, orden: e.target.value.replace(/[^\d-]/g, '') })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={f.activa} onChange={(e) => setF({ ...f, activa: e.target.checked })} /> Visible en el catálogo
        </label>
        <label className="campo ancho">
          <span>Descripción</span>
          <textarea rows={2} value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} />
        </label>
      </div>
      <p className="tenue" style={{ margin: '6px 0' }}>
        {c.productos} artículo(s) · portada: {c.portada_documento ? 'propia' : 'la primera foto de sus artículos'}
      </p>
      <div className="acciones" style={{ marginTop: 0 }}>
        <button
          className="primario"
          disabled={ocupado || !cambiado || !f.nombre.trim()}
          onClick={() =>
            ejecutar(() => api('PATCH', `/api/colecciones/${c.id}`, { nombre: f.nombre, descripcion: f.descripcion || null, orden: Number(f.orden) || 0, activa: f.activa }), 'Colección guardada.')
              .then(alGuardar)
              .catch(() => {})
          }
        >
          Guardar
        </button>
        <button disabled={ocupado} onClick={() => portada.current?.click()}>
          {c.portada_documento ? 'Cambiar portada' : 'Subir portada'}
        </button>
        {c.portada_documento && (
          <button disabled={ocupado} onClick={() => ejecutar(() => api('DELETE', `/api/colecciones/${c.id}/portada`), 'Portada quitada.').then(alGuardar).catch(() => {})}>
            Quitar portada
          </button>
        )}
        <button onClick={() => copiarEnlace(`${base}/coleccion/${c.slug}`, avisar)}>Copiar enlace</button>
        <a className="boton" href={`/catalogo/coleccion/${c.slug}`} target="_blank" rel="noreferrer">
          Ver
        </a>
        <input
          ref={portada}
          type="file"
          hidden
          accept="image/jpeg,image/png,image/webp"
          onChange={async (e) => {
            const a = e.target.files?.[0];
            e.target.value = '';
            if (a) await ejecutar(() => subir(`/api/colecciones/${c.id}/portada`, [a]), 'Portada guardada.').then(alGuardar).catch(() => {});
          }}
        />
      </div>
    </div>
  );
}

/** Arma un enlace del catálogo con filtros (por ejemplo: broches por debajo de RD$1,500). */
function EnlaceConFiltros({ d, base }: { d: Datos; base: string }) {
  const avisar = useAviso();
  const [f, setF] = useState({ categoria: '', coleccion: '', min: '', max: '', q: '', orden: '' });
  const materiales = [...new Set(d.productos.filter((p) => p.visible && p.material).map((p) => p.material!))].sort((a, b) => a.localeCompare(b, 'es'));
  const [material, setMaterial] = useState('');
  const slugM = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const qs = new URLSearchParams();
  if (f.q) qs.set('q', f.q);
  if (material) qs.set('material', slugM(material));
  if (f.min) qs.set('min', f.min);
  if (f.max) qs.set('max', f.max);
  if (f.orden) qs.set('orden', f.orden);
  const ruta = f.categoria ? `/categoria/${f.categoria}` : f.coleccion ? `/coleccion/${f.coleccion}` : '';
  const url = `${base}${ruta}${qs.toString() ? `?${qs}` : ''}`;
  return (
    <div className="tarjeta">
      <h2>Enlace con filtros</h2>
      <p className="tenue">Por ejemplo: broches por debajo de RD$1,500, o una colección ordenada por precio.</p>
      <div className="campos">
        <label className="campo">
          <span>Categoría</span>
          <select value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value, coleccion: '' })}>
            <option value="">Todas</option>
            {d.categorias.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span>Colección</span>
          <select value={f.coleccion} onChange={(e) => setF({ ...f, coleccion: e.target.value, categoria: '' })}>
            <option value="">Todas</option>
            {d.colecciones.filter((x) => x.activa).map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span>Material</span>
          <select value={material} onChange={(e) => setMaterial(e.target.value)}>
            <option value="">Todos</option>
            {materiales.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label className="campo">
          <span>Precio desde (RD$)</span>
          <input inputMode="numeric" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value.replace(/\D/g, '') })} />
        </label>
        <label className="campo">
          <span>Hasta (RD$)</span>
          <input inputMode="numeric" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value.replace(/\D/g, '') })} />
        </label>
        <label className="campo">
          <span>Orden</span>
          <select value={f.orden} onChange={(e) => setF({ ...f, orden: e.target.value })}>
            <option value="">Novedades</option>
            <option value="precio_asc">Precio: menor a mayor</option>
            <option value="precio_desc">Precio: mayor a menor</option>
          </select>
        </label>
        <label className="campo ancho">
          <span>Búsqueda (opcional)</span>
          <input value={f.q} placeholder="Ej.: larimar" onChange={(e) => setF({ ...f, q: e.target.value })} />
        </label>
      </div>
      <p style={{ wordBreak: 'break-all', fontSize: '0.85rem' }}>{url}</p>
      <div className="acciones">
        <button onClick={() => copiarEnlace(url, avisar)}>Copiar enlace</button>
        <a className="boton" href={url.replace(base, '/catalogo')} target="_blank" rel="noreferrer">
          Ver
        </a>
      </div>
    </div>
  );
}
