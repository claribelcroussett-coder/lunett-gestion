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

export async function subir<T = any>(url: string, archivos: File[], campos: Record<string, string> = {}): Promise<T> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) fd.append(k, v);
  for (const a of archivos) fd.append('archivo', a, a.name);
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'x-lunett': '1' }, body: fd });
  return tratar<T>(r);
}

/** Obtiene un enlace temporal firmado para ver un documento privado. */
export async function enlaceDocumento(id: string): Promise<string> {
  return (await api<{ url: string }>('GET', `/api/documentos/${id}/enlace`)).url;
}
