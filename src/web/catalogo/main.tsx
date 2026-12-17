import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import '@fontsource/cormorant-garamond/latin-400.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import './catalogo.css';
import { Catalogo, Cliente, MAX_POR_ARTICULO, Producto, compartir, enlaceCatalogo, enlaceCategoria, enlaceColeccion, enlaceProducto, precio, useCatalogo, useCliente } from './datos';

// ---------- Iconos de línea (sin adornos) ----------
const Icono = ({ d, relleno = false, tam = 22 }: { d: string; relleno?: boolean; tam?: number }) => (
  <svg width={tam} height={tam} viewBox="0 0 24 24" fill={relleno ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const I = {
  corazon: 'M12 20s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 10c0 5.65-7 10-7 10z',
  bolsa: 'M6 8h12l-1 12H7L6 8zm3 0V6a3 3 0 0 1 6 0v2',
  buscar: 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zm9 3-4.5-4.5',
  compartir: 'M12 15V3m0 0L8 7m4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6',
  atras: 'M15 18l-6-6 6-6',
  cerrar: 'M6 6l12 12M18 6 6 18',
  filtros: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4',
  instagram: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zm5 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm5.5-1.5v.01',
  whatsapp: 'M4 20l1.3-3.9A8 8 0 1 1 8 19.3L4 20zm5-12c-.5 0-1 .6-1 1.4 0 2.4 3.2 5.6 5.6 5.6.8 0 1.4-.5 1.4-1l-.2-.9-1.8-.7-.8.8c-1-.4-2.2-1.6-2.6-2.6l.8-.8-.7-1.8L9 8z',
  web: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm-9-9h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z',
};

function Toast({ texto }: { texto: string | null }) {
  return texto ? <div className="cat-toast" role="status">{texto}</div> : null;
}
function useToast() {
  const [t, setT] = useState<string | null>(null);
  const ref = useRef<number>(0);
  return {
    texto: t,
    mostrar: (x: string) => {
      setT(x);
      clearTimeout(ref.current);
      ref.current = window.setTimeout(() => setT(null), 2200);
    },
  };
}

// ---------- Estructura ----------
function Encabezado({ c, cliente }: { c: Catalogo; cliente: Cliente }) {
  const n = cliente.seleccion.reduce((a, s) => a + s.cantidad, 0);
  return (
    <header className="cat-encabezado">
      <div className="cat-encabezado-in">
        <Link to="/favoritos" className="cat-icono" aria-label={`Favoritos (${cliente.favoritos.length})`}>
          <Icono d={I.corazon} />
          {cliente.favoritos.length > 0 && <span className="cat-burbuja">{cliente.favoritos.length}</span>}
        </Link>
        <Link to="/" className="cat-marca" aria-label="Inicio del catálogo">
          {c.logo ? <img src={c.logo} alt="Lunett" /> : <span className="cat-marca-texto">{c.titulo}</span>}
        </Link>
        <Link to="/seleccion" className="cat-icono" aria-label={`Mi selección (${n})`}>
          <Icono d={I.bolsa} />
          {n > 0 && <span className="cat-burbuja">{n}</span>}
        </Link>
      </div>
      {c.vista_previa && <div className="cat-previa">Vista previa: el catálogo todavía no está habilitado para clientes.</div>}
    </header>
  );
}

function Tarjeta({ p, cliente }: { p: Producto; cliente: Cliente }) {
  const fav = cliente.esFavorito(p.codigo);
  return (
    <article className="cat-tarjeta">
      <Link to={`/p/${encodeURIComponent(p.codigo)}`} className="cat-tarjeta-foto">
        {p.fotos[0] ? <img src={p.fotos[0].mini} alt={p.nombre} loading="lazy" /> : <span className="cat-sin-foto" aria-hidden="true" />}
        {p.novedad && <span className="cat-etiqueta">Novedad</span>}
      </Link>
      <button className={`cat-fav ${fav ? 'activo' : ''}`} aria-pressed={fav} aria-label={fav ? 'Quitar de favoritos' : 'Añadir a favoritos'} onClick={() => cliente.alternarFavorito(p.codigo)}>
        <Icono d={I.corazon} relleno={fav} tam={18} />
      </button>
      <Link to={`/p/${encodeURIComponent(p.codigo)}`} className="cat-tarjeta-texto">
        <h3>{p.nombre}</h3>
        <p className="cat-precio">{precio(p.precio_cent)}</p>
      </Link>
    </article>
  );
}

function Rejilla({ productos, cliente }: { productos: Producto[]; cliente: Cliente }) {
  if (!productos.length) return <p className="cat-vacio">No hay artículos para mostrar.</p>;
  return (
    <div className="cat-rejilla">
      {productos.map((p) => (
        <Tarjeta key={p.codigo} p={p} cliente={cliente} />
      ))}
    </div>
  );
}

// ---------- Inicio: búsqueda, filtros y orden ----------
type Orden = 'novedades' | 'precio_asc' | 'precio_desc';
const normal = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function filtrar(ps: Producto[], f: { q: string; categoria: string; coleccion: string; material: string; min: string; max: string; orden: Orden }) {
  const q = normal(f.q.trim());
  const min = f.min ? Number(f.min) * 100 : null;
  const max = f.max ? Number(f.max) * 100 : null;
  const r = ps.filter(
    (p) =>
      (!q || normal([p.nombre, p.descripcion, p.material, p.codigo, p.categoria].filter(Boolean).join(' ')).includes(q)) &&
      (!f.categoria || p.categoria_slug === f.categoria) &&
      (!f.coleccion || p.colecciones.some((c) => c.slug === f.coleccion)) &&
      (!f.material || (p.material && normal(p.material).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') === f.material)) &&
      (min === null || p.precio_cent >= min) &&
      (max === null || p.precio_cent <= max),
  );
  const nov = (p: Producto) => (p.novedad ? 1 : 0);
  if (f.orden === 'precio_asc') r.sort((a, b) => a.precio_cent - b.precio_cent);
  else if (f.orden === 'precio_desc') r.sort((a, b) => b.precio_cent - a.precio_cent);
  else r.sort((a, b) => nov(b) - nov(a) || (b.publicado_en ?? '').localeCompare(a.publicado_en ?? '') || a.nombre.localeCompare(b.nombre, 'es'));
  return r;
}

function Explorar({ c, cliente, fijo }: { c: Catalogo; cliente: Cliente; fijo?: { categoria?: string; coleccion?: string } }) {
  const [sp, setSp] = useSearchParams();
  const [panel, setPanel] = useState(false);
  const toast = useToast();
  const f = {
    q: sp.get('q') ?? '',
    categoria: fijo?.categoria ?? sp.get('categoria') ?? '',
    coleccion: fijo?.coleccion ?? sp.get('coleccion') ?? '',
    material: sp.get('material') ?? '',
    min: sp.get('min') ?? '',
    max: sp.get('max') ?? '',
    orden: (sp.get('orden') as Orden) || 'novedades',
  };
  const fijar = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    setSp(n, { replace: true });
  };
  const lista = useMemo(() => filtrar(c.productos, f), [c.productos, sp, fijo?.categoria, fijo?.coleccion]); // eslint-disable-line react-hooks/exhaustive-deps
  const destacados = c.productos.filter((p) => p.destacado);
  const filtrosActivos = [f.material, f.min, f.max, fijo?.categoria ? '' : f.categoria, fijo?.coleccion ? '' : f.coleccion].filter(Boolean).length;
  const cat = fijo?.categoria ? c.categorias.find((x) => x.slug === fijo.categoria) : null;
  const col = fijo?.coleccion ? c.colecciones.find((x) => x.slug === fijo.coleccion) : null;
  const titulo = cat?.nombre ?? col?.nombre ?? null;
  const portada = !fijo && !f.q && !filtrosActivos;

  return (
    <main className="cat-principal">
      {titulo ? (
        <section className="cat-cabeza">
          <p className="cat-ojo">{cat ? 'Categoría' : 'Colección'}</p>
          <h1>{titulo}</h1>
          {col?.descripcion && <p className="cat-intro">{col.descripcion}</p>}
          <button
            className="cat-boton-texto"
            onClick={async () => {
              const r = await compartir(titulo, cat ? enlaceCategoria(cat.slug) : enlaceColeccion(col!.slug));
              if (r === 'copiado') toast.mostrar('Enlace copiado');
            }}
          >
            <Icono d={I.compartir} tam={16} /> Compartir
          </button>
        </section>
      ) : null}

      <div className="cat-busqueda">
        <Icono d={I.buscar} tam={18} />
        <input type="search" placeholder="Buscar por nombre, material o código" value={f.q} onChange={(e) => fijar('q', e.target.value)} aria-label="Buscar" />
      </div>

      {!fijo && c.categorias.length > 0 && (
        <nav className="cat-chips" aria-label="Categorías">
          <button className={!f.categoria ? 'activo' : ''} onClick={() => fijar('categoria', '')}>
            Todo
          </button>
          {c.categorias.map((x) => (
            <button key={x.slug} className={f.categoria === x.slug ? 'activo' : ''} onClick={() => fijar('categoria', f.categoria === x.slug ? '' : x.slug)}>
              {x.nombre}
            </button>
          ))}
        </nav>
      )}

      <div className="cat-barra">
        <button className="cat-boton-texto" onClick={() => setPanel(true)}>
          <Icono d={I.filtros} tam={16} /> Filtrar{filtrosActivos ? ` (${filtrosActivos})` : ''}
        </button>
        {(filtrosActivos > 0 || f.q) && (
          <button
            className="cat-boton-texto"
            aria-label="Compartir esta búsqueda"
            onClick={async () => {
              const url = enlaceCatalogo(location.pathname.replace(/^\/catalogo/, '') + location.search);
              const r = await compartir('Selección Lunett', url);
              if (r === 'copiado') toast.mostrar('Enlace copiado');
            }}
          >
            <Icono d={I.compartir} tam={16} />
          </button>
        )}
        <span className="cat-conteo">{lista.length} {lista.length === 1 ? 'pieza' : 'piezas'}</span>
        <select value={f.orden} onChange={(e) => fijar('orden', e.target.value === 'novedades' ? '' : e.target.value)} aria-label="Ordenar">
          <option value="novedades">Novedades</option>
          <option value="precio_asc">Precio: menor a mayor</option>
          <option value="precio_desc">Precio: mayor a menor</option>
        </select>
      </div>

      {portada && destacados.length > 0 && (
        <section className="cat-seccion">
          <h2>Destacados</h2>
          <div className="cat-carrusel">
            {destacados.map((p) => (
              <Tarjeta key={p.codigo} p={p} cliente={cliente} />
            ))}
          </div>
        </section>
      )}
      {portada && c.colecciones.length > 0 && (
        <section className="cat-seccion">
          <h2>Colecciones</h2>
          <div className="cat-colecciones">
            {c.colecciones.map((x) => {
              const foto = x.portada ?? c.productos.find((p) => p.colecciones.some((y) => y.slug === x.slug) && p.fotos[0])?.fotos[0];
              return (
                <Link key={x.slug} to={`/coleccion/${x.slug}`} className="cat-coleccion">
                  {foto && <img src={foto.mini} alt="" loading="lazy" />}
                  <span>{x.nombre}</span>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {portada && <h2 className="cat-titulo-lista">Todas las piezas</h2>}
      <Rejilla productos={lista} cliente={cliente} />

      {panel && (
        <div className="cat-hoja-fondo" onClick={() => setPanel(false)}>
          <div className="cat-hoja" role="dialog" aria-label="Filtros" onClick={(e) => e.stopPropagation()}>
            <div className="cat-hoja-cabeza">
              <h2>Filtrar</h2>
              <button className="cat-icono" aria-label="Cerrar" onClick={() => setPanel(false)}>
                <Icono d={I.cerrar} />
              </button>
            </div>
            {!fijo?.categoria && (
              <label className="cat-campo">
                <span>Categoría</span>
                <select value={f.categoria} onChange={(e) => fijar('categoria', e.target.value)}>
                  <option value="">Todas</option>
                  {c.categorias.map((x) => (
                    <option key={x.slug} value={x.slug}>
                      {x.nombre}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!fijo?.coleccion && c.colecciones.length > 0 && (
              <label className="cat-campo">
                <span>Colección</span>
                <select value={f.coleccion} onChange={(e) => fijar('coleccion', e.target.value)}>
                  <option value="">Todas</option>
                  {c.colecciones.map((x) => (
                    <option key={x.slug} value={x.slug}>
                      {x.nombre}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {c.materiales.length > 0 && (
              <label className="cat-campo">
                <span>Material</span>
                <select value={f.material} onChange={(e) => fijar('material', e.target.value)}>
                  <option value="">Todos</option>
                  {c.materiales.map((x) => (
                    <option key={x.slug} value={x.slug}>
                      {x.nombre}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="cat-rango">
              <label className="cat-campo">
                <span>Precio desde (RD$)</span>
                <input inputMode="numeric" value={f.min} onChange={(e) => fijar('min', e.target.value.replace(/\D/g, ''))} />
              </label>
              <label className="cat-campo">
                <span>Hasta (RD$)</span>
                <input inputMode="numeric" value={f.max} onChange={(e) => fijar('max', e.target.value.replace(/\D/g, ''))} />
              </label>
            </div>
            <div className="cat-hoja-acciones">
              <button
                className="cat-boton-secundario"
                onClick={() => {
                  const n = new URLSearchParams(sp);
                  ['material', 'min', 'max', ...(fijo?.categoria ? [] : ['categoria']), ...(fijo?.coleccion ? [] : ['coleccion'])].forEach((k) => n.delete(k));
                  setSp(n, { replace: true });
                }}
              >
                Limpiar
              </button>
              <button className="cat-boton" onClick={() => setPanel(false)}>
                Ver {lista.length} {lista.length === 1 ? 'pieza' : 'piezas'}
              </button>
            </div>
          </div>
        </div>
      )}
      <Toast texto={toast.texto} />
    </main>
  );
}

// ---------- Ficha del artículo ----------
function Galeria({ p }: { p: Producto }) {
  const [i, setI] = useState(0);
  const [ampliada, setAmpliada] = useState<number | null>(null);
  const tira = useRef<HTMLDivElement>(null);
  const ir = (n: number) => tira.current?.scrollTo({ left: n * tira.current.clientWidth, behavior: 'smooth' });
  if (!p.fotos.length) return <div className="cat-galeria"><div className="cat-galeria-vacia" aria-hidden="true" /></div>;
  return (
    <div className="cat-galeria">
      <div className="cat-galeria-tira" ref={tira} onScroll={(e) => setI(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {p.fotos.map((f, n) => (
          <button key={f.web} className="cat-galeria-foto" onClick={() => setAmpliada(n)} aria-label={`Ampliar foto ${n + 1}`}>
            <img src={f.web} alt={`${p.nombre}, foto ${n + 1}`} loading={n ? 'lazy' : 'eager'} />
          </button>
        ))}
      </div>
      {p.fotos.length > 1 && (
        <div className="cat-puntos">
          {p.fotos.map((f, n) => (
            <button key={f.web} className={n === i ? 'activo' : ''} aria-label={`Foto ${n + 1}`} onClick={() => ir(n)} />
          ))}
        </div>
      )}
      {ampliada !== null && <Visor fotos={p.fotos.map((f) => f.web)} inicio={ampliada} nombre={p.nombre} cerrar={() => setAmpliada(null)} />}
    </div>
  );
}

/** Foto a pantalla completa: deslizar entre fotos, tocar para acercar (y pellizcar en el teléfono). */
function Visor({ fotos, inicio, nombre, cerrar }: { fotos: string[]; inicio: number; nombre: string; cerrar: () => void }) {
  const [i, setI] = useState(inicio);
  const [zoom, setZoom] = useState(false);
  const toque = useRef<number | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cerrar();
      if (e.key === 'ArrowRight') setI((x) => Math.min(fotos.length - 1, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    document.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', k);
      document.body.style.overflow = '';
    };
  }, [cerrar, fotos.length]);
  useEffect(() => setZoom(false), [i]);
  return (
    <div
      className="cat-visor"
      role="dialog"
      aria-label="Foto ampliada"
      onTouchStart={(e) => (toque.current = e.touches.length === 1 ? e.touches[0].clientX : null)}
      onTouchEnd={(e) => {
        if (zoom || toque.current === null) return;
        const dx = e.changedTouches[0].clientX - toque.current;
        if (dx < -50) setI((x) => Math.min(fotos.length - 1, x + 1));
        if (dx > 50) setI((x) => Math.max(0, x - 1));
      }}
    >
      <button className="cat-visor-cerrar" aria-label="Cerrar" onClick={cerrar}>
        <Icono d={I.cerrar} />
      </button>
      <div className={`cat-visor-marco ${zoom ? 'zoom' : ''}`}>
        <img src={fotos[i]} alt={`${nombre}, foto ${i + 1}`} onClick={() => setZoom(!zoom)} />
      </div>
      {fotos.length > 1 && (
        <div className="cat-visor-pie">
          {i + 1} / {fotos.length}
        </div>
      )}
    </div>
  );
}

function Ficha({ c, cliente }: { c: Catalogo; cliente: Cliente }) {
  const { codigo } = useParams();
  const cod = decodeURIComponent(codigo!);
  const p = c.productos.find((x) => x.codigo === cod);
  const [n, setN] = useState(1);
  const toast = useToast();
  const nav = useNavigate();
  useEffect(() => window.scrollTo(0, 0), [cod]);
  if (!p)
    return (
      <main className="cat-principal cat-centro">
        <h1>Esta pieza no está disponible por ahora</h1>
        <p className="cat-intro">Puede que se haya agotado. Le invitamos a ver el resto del catálogo.</p>
        <Link to="/" className="cat-boton">
          Ver el catálogo
        </Link>
      </main>
    );
  const fav = cliente.esFavorito(p.codigo);
  const yaEn = cliente.cantidadEn(p.codigo);
  return (
    <main className="cat-ficha">
      <button className="cat-volver" onClick={() => (history.length > 1 ? nav(-1) : nav('/'))}>
        <Icono d={I.atras} tam={18} /> Volver
      </button>
      <div className="cat-ficha-rejilla">
        <Galeria p={p} />
        <div className="cat-ficha-texto">
          {p.categoria && (
            <Link to={`/categoria/${p.categoria_slug}`} className="cat-ojo">
              {p.categoria}
            </Link>
          )}
          <h1>{p.nombre}</h1>
          <p className="cat-precio-grande">{precio(p.precio_cent)}</p>
          <p className="cat-disponible">Disponible</p>
          {p.descripcion && <p className="cat-descripcion">{p.descripcion}</p>}
          <dl className="cat-datos">
            {p.material && (
              <>
                <dt>Material</dt>
                <dd>{p.material}</dd>
              </>
            )}
            {p.colecciones.length > 0 && (
              <>
                <dt>Colección</dt>
                <dd>
                  {p.colecciones.map((x, k) => (
                    <span key={x.slug}>
                      {k > 0 && ', '}
                      <Link to={`/coleccion/${x.slug}`}>{x.nombre}</Link>
                    </span>
                  ))}
                </dd>
              </>
            )}
            {p.temporada && (
              <>
                <dt>Temporada</dt>
                <dd>{p.temporada}</dd>
              </>
            )}
            <dt>Código</dt>
            <dd>{p.codigo}</dd>
          </dl>
          <div className="cat-cantidad" aria-label="Cantidad">
            <button onClick={() => setN(Math.max(1, n - 1))} aria-label="Menos">
              −
            </button>
            <span>{n}</span>
            <button onClick={() => setN(Math.min(MAX_POR_ARTICULO, n + 1))} aria-label="Más">
              +
            </button>
          </div>
          <div className="cat-ficha-acciones">
            <button
              className="cat-boton"
              onClick={() => {
                cliente.agregar(p.codigo, n);
                toast.mostrar('Añadido a su selección');
              }}
            >
              Añadir a mi selección
            </button>
            <button className={`cat-boton-icono ${fav ? 'activo' : ''}`} aria-pressed={fav} aria-label={fav ? 'Quitar de favoritos' : 'Añadir a favoritos'} onClick={() => cliente.alternarFavorito(p.codigo)}>
              <Icono d={I.corazon} relleno={fav} />
            </button>
            <button
              className="cat-boton-icono"
              aria-label="Compartir"
              onClick={async () => {
                const r = await compartir(p.nombre, enlaceProducto(p.codigo));
                if (r === 'copiado') toast.mostrar('Enlace copiado');
              }}
            >
              <Icono d={I.compartir} />
            </button>
          </div>
          {yaEn > 0 && (
            <p className="cat-nota">
              Tiene {yaEn} en su selección. <Link to="/seleccion">Ver mi selección</Link>
            </p>
          )}
        </div>
      </div>
      <Toast texto={toast.texto} />
    </main>
  );
}

// ---------- Favoritos ----------
function Favoritos({ c, cliente }: { c: Catalogo; cliente: Cliente }) {
  const lista = c.productos.filter((p) => cliente.esFavorito(p.codigo));
  const agotados = cliente.favoritos.filter((x) => !c.productos.some((p) => p.codigo === x)).length;
  return (
    <main className="cat-principal">
      <section className="cat-cabeza">
        <h1>Favoritos</h1>
        <p className="cat-intro">Se guardan solo en este teléfono.</p>
      </section>
      <Rejilla productos={lista} cliente={cliente} />
      {agotados > 0 && <p className="cat-nota">{agotados === 1 ? 'Una pieza guardada ya no está disponible.' : `${agotados} piezas guardadas ya no están disponibles.`}</p>}
    </main>
  );
}

// ---------- Selección y pedido por WhatsApp ----------
type Verif = { codigo: string; disponible: boolean; cantidad_ok: boolean; precio_cent: number | null }[];

function Seleccion({ c, cliente }: { c: Catalogo; cliente: Cliente }) {
  const [verif, setVerif] = useState<Verif | null>(null);
  const [revisando, setRevisando] = useState(false);
  const clave = JSON.stringify(cliente.seleccion);
  // Comprueba disponibilidad y precios cada vez que cambia la selección (no revela cantidades: solo sí/no).
  useEffect(() => {
    if (!cliente.seleccion.length) return setVerif(null);
    let vivo = true;
    setRevisando(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch('/api/publico/catalogo/verificar', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'x-lunett': '1' },
          body: JSON.stringify({ items: cliente.seleccion }),
        });
        if (vivo && r.ok) setVerif((await r.json()).items);
      } finally {
        if (vivo) setRevisando(false);
      }
    }, 350);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [clave]); // eslint-disable-line react-hooks/exhaustive-deps

  const filas = cliente.seleccion.map((s) => {
    const p = c.productos.find((x) => x.codigo === s.codigo) ?? null;
    const v = verif?.find((x) => x.codigo === s.codigo);
    const disponible = v ? v.disponible : !!p;
    const precioCent = v?.precio_cent ?? p?.precio_cent ?? null;
    return { ...s, p, disponible, cantidad_ok: v ? v.cantidad_ok : true, precio_cent: precioCent };
  });
  const validas = filas.filter((f) => f.disponible && f.p && f.precio_cent != null);
  const total = validas.reduce((a, f) => a + f.precio_cent! * f.cantidad, 0);
  const problemas = filas.some((f) => !f.disponible || !f.cantidad_ok);
  const listo = !!c.whatsapp && validas.length > 0 && !problemas && !revisando && verif !== null;

  const mensaje = [
    'Hola, Lunett. Me gustaría pedir esta selección:',
    '',
    ...validas.flatMap((f, i) => [
      `${i + 1}. ${f.p!.nombre}`,
      `Código: ${f.codigo}`,
      `Cantidad: ${f.cantidad}`,
      `Precio unitario: ${precio(f.precio_cent!)}`,
      `Subtotal: ${precio(f.precio_cent! * f.cantidad)}`,
      enlaceProducto(f.codigo),
      '',
    ]),
    `Total: ${precio(total)}`,
  ].join('\n');
  const wa = c.whatsapp ? `https://wa.me/${c.whatsapp}?text=${encodeURIComponent(mensaje)}` : null;

  return (
    <main className="cat-principal cat-seleccion">
      <section className="cat-cabeza">
        <h1>Mi selección</h1>
        <p className="cat-intro">Elija sus piezas y envíenos la lista por WhatsApp. Le confirmaremos disponibilidad, entrega y pago.</p>
      </section>
      {!filas.length ? (
        <div className="cat-centro">
          <p className="cat-vacio">Todavía no ha elegido ninguna pieza.</p>
          <Link to="/" className="cat-boton">
            Ver el catálogo
          </Link>
        </div>
      ) : (
        <>
          <ul className="cat-lista">
            {filas.map((f) => (
              <li key={f.codigo} className={!f.disponible ? 'no-disponible' : ''}>
                <Link to={`/p/${encodeURIComponent(f.codigo)}`} className="cat-lista-foto">
                  {f.p?.fotos[0] ? <img src={f.p.fotos[0].mini} alt="" /> : <span />}
                </Link>
                <div className="cat-lista-texto">
                  <h3>{f.p?.nombre ?? f.codigo}</h3>
                  <p className="cat-pequeno">Código {f.codigo}</p>
                  {f.disponible && f.precio_cent != null ? (
                    <>
                      <p className="cat-pequeno">{precio(f.precio_cent)} c/u</p>
                      <div className="cat-cantidad pequena">
                        <button onClick={() => cliente.fijarCantidad(f.codigo, f.cantidad - 1)} aria-label="Menos" disabled={f.cantidad <= 1}>
                          −
                        </button>
                        <span>{f.cantidad}</span>
                        <button onClick={() => cliente.fijarCantidad(f.codigo, f.cantidad + 1)} aria-label="Más" disabled={f.cantidad >= MAX_POR_ARTICULO}>
                          +
                        </button>
                      </div>
                      {!f.cantidad_ok && <p className="cat-aviso">No tenemos esa cantidad disponible. Reduzca la cantidad.</p>}
                    </>
                  ) : (
                    <p className="cat-aviso">Ya no está disponible.</p>
                  )}
                </div>
                <div className="cat-lista-fin">
                  {f.disponible && f.precio_cent != null && <strong>{precio(f.precio_cent * f.cantidad)}</strong>}
                  <button className="cat-boton-texto" onClick={() => cliente.quitar(f.codigo)}>
                    Quitar
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="cat-total">
            <span>Total</span>
            <strong>{precio(total)}</strong>
          </div>
          {!c.whatsapp && <p className="cat-aviso">El envío por WhatsApp no está configurado todavía.</p>}
          {wa && listo ? (
            <a className="cat-boton cat-ancho" href={wa} target="_blank" rel="noreferrer">
              Enviar mi selección por WhatsApp
            </a>
          ) : (
            <button className="cat-boton cat-ancho" disabled>
              {revisando ? 'Comprobando disponibilidad…' : problemas ? 'Revise los artículos marcados' : 'Enviar mi selección por WhatsApp'}
            </button>
          )}
          <p className="cat-nota">Enviar la selección no la reserva ni realiza ningún cobro: confirmaremos su pedido por WhatsApp.</p>
        </>
      )}
    </main>
  );
}

// ---------- Aplicación ----------
function Categoria(props: { c: Catalogo; cliente: Cliente }) {
  const { slug } = useParams();
  return <Explorar {...props} fijo={{ categoria: slug }} />;
}
function Coleccion(props: { c: Catalogo; cliente: Cliente }) {
  const { slug } = useParams();
  return <Explorar {...props} fijo={{ coleccion: slug }} />;
}

function Aplicacion() {
  const { datos, estado } = useCatalogo();
  const cliente = useCliente();
  const loc = useLocation();
  useEffect(() => {
    if (!loc.pathname.startsWith('/p/')) window.scrollTo(0, 0);
  }, [loc.pathname]);
  if (estado === 'cargando') return <div className="cat-cargando" aria-busy="true" />;
  if (estado === 'no_disponible')
    return (
      <main className="cat-principal cat-centro cat-pantalla">
        <h1>El catálogo no está disponible por ahora</h1>
        <p className="cat-intro">Vuelva a intentarlo más tarde.</p>
      </main>
    );
  if (!datos)
    return (
      <main className="cat-principal cat-centro cat-pantalla">
        <h1>No se pudo cargar el catálogo</h1>
        <button className="cat-boton" onClick={() => location.reload()}>
          Intentar de nuevo
        </button>
      </main>
    );
  return (
    <>
      <Encabezado c={datos} cliente={cliente} />
      <Routes>
        <Route path="/" element={<Explorar c={datos} cliente={cliente} />} />
        <Route path="/p/:codigo" element={<Ficha c={datos} cliente={cliente} />} />
        <Route path="/categoria/:slug" element={<Categoria c={datos} cliente={cliente} />} />
        <Route path="/coleccion/:slug" element={<Coleccion c={datos} cliente={cliente} />} />
        <Route path="/favoritos" element={<Favoritos c={datos} cliente={cliente} />} />
        <Route path="/seleccion" element={<Seleccion c={datos} cliente={cliente} />} />
        <Route path="*" element={<Explorar c={datos} cliente={cliente} />} />
      </Routes>
      <footer className="cat-pie">
        {datos.logo && <img src={datos.logo} alt="Lunett" />}
        <nav className="cat-pie-enlaces" aria-label="Lunett en otros canales">
          {datos.enlaces.instagram && (
            <a href={datos.enlaces.instagram} target="_blank" rel="noreferrer">
              <Icono d={I.instagram} tam={18} /> Instagram
            </a>
          )}
          {datos.enlaces.whatsapp && (
            <a href={datos.enlaces.whatsapp} target="_blank" rel="noreferrer">
              <Icono d={I.whatsapp} tam={18} /> WhatsApp
            </a>
          )}
          {datos.enlaces.sitio_web && (
            <a href={datos.enlaces.sitio_web} target="_blank" rel="noreferrer">
              <Icono d={I.web} tam={18} /> {datos.enlaces.sitio_web.replace(/^https?:\/\/(www\.)?/, '')}
            </a>
          )}
        </nav>
        <p>Precios en pesos dominicanos. Pedidos por WhatsApp.</p>
      </footer>
    </>
  );
}

createRoot(document.getElementById('catalogo')!).render(
  <StrictMode>
    <BrowserRouter basename="/catalogo">
      <Aplicacion />
    </BrowserRouter>
  </StrictMode>,
);
