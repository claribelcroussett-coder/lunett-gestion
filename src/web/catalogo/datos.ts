/** Datos del catálogo público: solo lo que entrega /api/publico/catalogo (sin datos administrativos). */
import { useCallback, useEffect, useState } from 'react';

export interface Producto {
  codigo: string;
  nombre: string;
  descripcion: string | null;
  material: string | null;
  categoria: string | null;
  categoria_slug: string | null;
  colecciones: { nombre: string; slug: string }[];
  temporada: string | null;
  precio_cent: number;
  disponible: boolean;
  destacado: boolean;
  novedad: boolean;
  publicado_en: string | null;
  fotos: { mini: string; web: string }[];
}

export interface Catalogo {
  titulo: string;
  whatsapp: string | null;
  logo: string | null;
  vista_previa: boolean;
  categorias: { slug: string; nombre: string; productos: number }[];
  materiales: { slug: string; nombre: string; productos: number }[];
  colecciones: { nombre: string; slug: string; descripcion: string | null; portada: { mini: string; web: string } | null }[];
  productos: Producto[];
  url_publica: string | null;
  enlaces: { instagram: string | null; whatsapp: string | null; sitio_web: string | null };
}

/** Precio en pesos: sin decimales cuando es entero (RD$700), con dos si no (RD$700.50). */
export function precio(cent: number): string {
  const pesos = Math.floor(Math.abs(cent) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const c = Math.abs(cent) % 100;
  return `RD$${pesos}${c ? '.' + String(c).padStart(2, '0') : ''}`;
}

/** Dominio público para los enlaces que se comparten: el configurado en el servidor (APP_URL_PUBLICA) o el de esta página. */
let base = location.origin;
export const fijarDominio = (url: string | null) => {
  if (url) base = url.replace(/\/$/, '');
};
export const enlaceCatalogo = (ruta = '') => `${base}/catalogo${ruta}`;
export const enlaceProducto = (codigo: string) => enlaceCatalogo(`/p/${encodeURIComponent(codigo)}`);
export const enlaceCategoria = (slug: string) => enlaceCatalogo(`/categoria/${slug}`);
export const enlaceColeccion = (slug: string) => enlaceCatalogo(`/coleccion/${slug}`);

/** Carga el catálogo y lo actualiza al volver a la página y cada dos minutos (precios, existencias y fotos al día). */
export function useCatalogo() {
  const [datos, setDatos] = useState<Catalogo | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'no_disponible' | 'error'>('cargando');
  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/publico/catalogo', { credentials: 'same-origin' });
      if (r.status === 404) return setEstado('no_disponible');
      if (!r.ok) throw new Error();
      const d = (await r.json()) as Catalogo;
      fijarDominio(d.url_publica);
      setDatos(d);
      setEstado('ok');
    } catch {
      setEstado((e) => (e === 'ok' ? 'ok' : 'error'));
    }
  }, []);
  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 120_000);
    const v = () => document.visibilityState === 'visible' && cargar();
    document.addEventListener('visibilitychange', v);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', v);
    };
  }, [cargar]);
  return { datos, estado, recargar: cargar };
}

function useGuardado<T>(clave: string, inicial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const t = localStorage.getItem(clave);
      return t ? (JSON.parse(t) as T) : inicial;
    } catch {
      return inicial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(clave, JSON.stringify(v));
    } catch {
      /* navegador sin almacenamiento */
    }
  }, [clave, v]);
  return [v, setV] as const;
}

export const MAX_POR_ARTICULO = 10;

/** Favoritos y selección se guardan solo en el teléfono del cliente: sin cuentas ni datos personales. */
export function useCliente() {
  const [favoritos, setFavoritos] = useGuardado<string[]>('lunett.catalogo.favoritos', []);
  const [seleccion, setSeleccion] = useGuardado<{ codigo: string; cantidad: number }[]>('lunett.catalogo.seleccion', []);
  return {
    favoritos,
    esFavorito: (c: string) => favoritos.includes(c),
    alternarFavorito: (c: string) => setFavoritos((f) => (f.includes(c) ? f.filter((x) => x !== c) : [...f, c])),
    seleccion,
    cantidadEn: (c: string) => seleccion.find((s) => s.codigo === c)?.cantidad ?? 0,
    agregar: (c: string, n: number) =>
      setSeleccion((s) => {
        const ya = s.find((x) => x.codigo === c);
        if (ya) return s.map((x) => (x.codigo === c ? { ...x, cantidad: Math.min(MAX_POR_ARTICULO, x.cantidad + n) } : x));
        return [...s, { codigo: c, cantidad: Math.min(MAX_POR_ARTICULO, n) }];
      }),
    fijarCantidad: (c: string, n: number) => setSeleccion((s) => s.map((x) => (x.codigo === c ? { ...x, cantidad: Math.max(1, Math.min(MAX_POR_ARTICULO, n)) } : x))),
    quitar: (c: string) => setSeleccion((s) => s.filter((x) => x.codigo !== c)),
    vaciar: () => setSeleccion([]),
  };
}
export type Cliente = ReturnType<typeof useCliente>;

/** Compartir con el menú del teléfono (WhatsApp, Instagram…) o, si no hay, copiar el enlace. */
export async function compartir(titulo: string, url: string): Promise<'compartido' | 'copiado' | 'cancelado'> {
  if (navigator.share) {
    try {
      await navigator.share({ title: titulo, url });
      return 'compartido';
    } catch {
      return 'cancelado';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copiado';
  } catch {
    window.prompt('Copie el enlace:', url);
    return 'copiado';
  }
}
