/**
 * Servidor WhatAlo simulado en memoria, con la forma de la API pública que usa el cliente oficial
 * (@whatalo/plugin-sdk): /store, /products, /products/:id, /categories. Permite inyectar fallos.
 */
export interface ProductoSim {
  id: string; name: string; slug: string; description: string | null; price: number; compare_price: number | null;
  main_image: string | null; gallery: string[]; is_active: boolean; is_featured: boolean; sku: string | null;
  track_inventory: boolean; stock_quantity: number; condition: string; is_purchasable: boolean; has_discount: boolean;
  discount_percentage: number; created_at: string; updated_at: string;
}

export function crearWhataloSimulado() {
  const productos = new Map<string, ProductoSim>();
  let n = 0;
  let reloj = Date.parse('2026-12-01T00:00:00Z');
  const tick = () => new Date((reloj += 1000)).toISOString();
  const fallos: { metodo: string; ruta: RegExp; tipo: 'red_despues' | 'red_antes' | 500 | 422; veces: number }[] = [];
  const llamadas: string[] = [];

  const agregar = (p: Partial<ProductoSim>) => {
    const id = `prod_${++n}`;
    const t = tick();
    const prod: ProductoSim = {
      id, name: 'Sin nombre', slug: `producto-${n}`, description: null, price: 0, compare_price: null, main_image: null, gallery: [],
      is_active: true, is_featured: false, sku: null, track_inventory: false, stock_quantity: 0, condition: 'new', is_purchasable: true,
      has_discount: false, discount_percentage: 0, created_at: t, updated_at: t, ...p,
    };
    productos.set(id, prod);
    return prod;
  };

  const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'sim' } });

  const fetchSim = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const metodo = (init?.method ?? 'GET').toUpperCase();
    const ruta = url.pathname.replace(/^\/v1/, '');
    llamadas.push(`${metodo} ${ruta}`);
    if (init?.headers && !(init.headers as Record<string, string>)['X-API-Key']) return json(401, { error: { code: 'authentication_error', message: 'Falta clave' } });
    const f = fallos.find((x) => x.metodo === metodo && x.ruta.test(ruta) && x.veces > 0);
    if (f) f.veces--;
    if (f?.tipo === 'red_antes') throw new TypeError('fetch failed');
    if (f?.tipo === 500) return json(500, { error: { code: 'internal_error', message: 'Error' } });
    if (f?.tipo === 422) return json(422, { error: { code: 'validation_error', message: 'Inválido', details: [{ field: 'price', message: 'debe ser positivo' }] } });
    const cuerpo = init?.body ? JSON.parse(String(init.body)) : undefined;
    let resp: Response;
    if (metodo === 'GET' && ruta === '/store') {
      resp = json(200, { data: { id: 'st_1', name: 'Lunett Studio', slug: 'lunett', domain: 'www.lunettstudio.com', logo: null, description: null, currency: 'DOP', country: 'DO', timezone: 'America/Santo_Domingo', is_active: true, created_at: '2025-01-01' } });
    } else if (metodo === 'GET' && ruta === '/products') {
      let lista = [...productos.values()];
      const s = url.searchParams.get('search');
      if (s) lista = lista.filter((p) => p.name.toLowerCase().includes(s.toLowerCase()) || (p.sku ?? '').toLowerCase().includes(s.toLowerCase()));
      const per = Number(url.searchParams.get('per_page') ?? 20), page = Number(url.searchParams.get('page') ?? 1);
      resp = json(200, { data: lista.slice((page - 1) * per, page * per), pagination: { page, per_page: per, total: lista.length, total_pages: Math.max(1, Math.ceil(lista.length / per)) } });
    } else if (metodo === 'POST' && ruta === '/products') {
      resp = json(201, { data: agregar({ ...cuerpo, slug: String(cuerpo.name).toLowerCase().replace(/[^a-z0-9]+/g, '-') }) });
    } else if (/^\/products\/[^/]+$/.test(ruta)) {
      const id = ruta.split('/')[2];
      const p = productos.get(id);
      if (!p) resp = json(404, { error: { code: 'not_found', message: 'No existe' } });
      else if (metodo === 'GET') resp = json(200, { data: p });
      else if (metodo === 'PATCH') {
        Object.assign(p, cuerpo, { updated_at: tick() });
        resp = json(200, { data: p });
      } else resp = json(405, { error: { code: 'x', message: 'no' } });
    } else if (metodo === 'GET' && ruta === '/categories') {
      resp = json(200, { data: [{ id: 'cat_1', name: 'Aretes', slug: 'aretes', description: null, image: null, products_count: 0, is_active: true, position: 1, created_at: '', updated_at: '' }], pagination: { page: 1, per_page: 100, total: 1, total_pages: 1 } });
    } else resp = json(404, { error: { code: 'not_found', message: ruta } });
    if (f?.tipo === 'red_despues') throw new TypeError('fetch failed (respuesta perdida)');
    return resp;
  };

  return {
    productos,
    llamadas,
    agregar,
    fetch: fetchSim as unknown as typeof fetch,
    fallar: (metodo: string, ruta: RegExp, tipo: 'red_despues' | 'red_antes' | 500 | 422, veces = 1) => fallos.push({ metodo, ruta, tipo, veces }),
    tocarRemoto: (id: string, cambios: Partial<ProductoSim>) => Object.assign(productos.get(id)!, cambios, { updated_at: tick() }),
  };
}
