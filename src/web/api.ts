/** Cliente de la API. Todas las escrituras llevan la cabecera propia x-lunett (protección CSRF). */
export class ErrorApi extends Error {
  constructor(mensaje: string, public estado: number, public detalle?: any) {
    super(mensaje);
  }
}

async function tratar<T>(r: Response): Promise<T> {
  const tipo = r.headers.get('content-type') ?? '';
  const cuerpo = tipo.includes('application/json') ? await r.json() : await r.text();
  if (!r.ok) {
    if (r.status === 401) window.dispatchEvent(new Event('lunett:sesion'));
    const msg = typeof cuerpo === 'object' && cuerpo?.error ? cuerpo.error : `Error ${r.status}`;
    throw new ErrorApi(msg, r.status, typeof cuerpo === 'object' ? cuerpo.detalle : undefined);
  }
  return cuerpo as T;
}

export async function api<T = any>(metodo: string, url: string, cuerpo?: unknown): Promise<T> {
  const r = await fetch(url, {
    method: metodo,
    credentials: 'same-origin',
    headers: { 'x-lunett': '1', ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
  });
  return tratar<T>(r);
}

export async function subir<T = any>(url: string, archivos: File[], campos: Record<string, string> = {}, extra: { campo: string; archivo: Blob; nombre: string }[] = []): Promise<T> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  for (const a of archivos) fd.append('archivo', a, a.name);
  for (const x of extra) fd.append(x.campo, x.archivo, x.nombre);
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'x-lunett': '1' }, body: fd });
  return tratar<T>(r);
}

/** Obtiene un enlace temporal firmado para ver un documento privado. */
export async function enlaceDocumento(id: string): Promise<string> {
  return (await api<{ url: string }>('GET', `/api/documentos/${id}/enlace`)).url;
}

/**
 * Copia reducida de una foto de factura para la lectura automática (el servicio acepta hasta 5 MB por imagen).
 * Devuelve null si no hace falta reducirla. El original se envía siempre intacto.
 */
export async function copiaParaLectura(f: File, ladoMax = 2400): Promise<Blob | null> {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return null;
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(f);
  } catch {
    return null;
  }
  const escala = Math.min(1, ladoMax / Math.max(img.width, img.height));
  if (escala === 1 && f.size <= 3.5 * 1024 * 1024) return null;
  const lienzo = document.createElement('canvas');
  lienzo.width = Math.round(img.width * escala);
  lienzo.height = Math.round(img.height * escala);
  const g = lienzo.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, lienzo.width, lienzo.height);
  g.drawImage(img, 0, 0, lienzo.width, lienzo.height);
  for (const calidad of [0.88, 0.8, 0.7]) {
    const b = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad));
    if (b && b.size <= 3.5 * 1024 * 1024) return b;
  }
  return null;
}
