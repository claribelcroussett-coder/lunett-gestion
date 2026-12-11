import { describe, it, expect } from 'vitest';
import { crearEntorno, Entorno, png } from './ayuda.js';
import { crearWhataloSimulado } from './whatalo-simulado.js';

async function productoListo(e: Entorno, codigo: string, precio = 95_000) {
  const c = (await e.pedir('POST', '/api/compras', { proveedor: 'Medcrystal', fecha_compra: '2026-08-06', numero_factura: `F-${codigo}`, impuesto_tratamiento: 'incluido' })).json.id_compra;
  await e.pedir('PUT', `/api/compras/${c}/lineas`, { lineas: [{ codigo_producto: codigo, descripcion_original: 'Topo', cantidad_comprada: 2, costo_unitario_origen: '350' }] });
  expect((await e.pedir('POST', `/api/compras/${c}/confirmar`, {})).status).toBe(200);
  const l = (await e.pedir('GET', `/api/compras/${c}`)).json.lineas[0];
  await e.pedir('POST', `/api/compras/${c}/precios`, { precios: [{ id_linea_compra: l.id_linea_compra, precio_venta_final_cent: precio }] });
  const f = await e.subir(`/api/productos/${codigo}/fotos`, [{ nombre: 'f.png', datos: png(codigo.length) }]);
  await e.pedir('PATCH', `/api/fotos/${f.json.creadas[0]}`, { tipo: 'web', aprobada: true, principal: true });
  const r = await e.pedir('PATCH', `/api/productos/${codigo}`, { nombre: `Topo ${codigo}`, categoria: 'Aretes', descripcion_web: 'Topo de larimar', publicar_web: true, estado: 'aprobado' });
  expect(r.status).toBe(200);
  const p = (await e.pedir('GET', `/api/productos/${codigo}`)).json;
  expect(p.estado.listo_para_publicar).toBe(true);
}

describe('Credenciales ausentes', () => {
  it('cada servicio muestra su estado real y no finge conexión', async () => {
    const e = await crearEntorno();
    const c = (await e.pedir('GET', '/api/conexiones')).json as { sistema: string; estado: string; detalle: string }[];
    const est = Object.fromEntries(c.map((x) => [x.sistema, x.estado]));
    expect(est).toEqual({ extraccion: 'no_configurado', whatalo: 'no_configurado', invoice_manager: 'no_configurado', onedrive: 'no_configurado', google_drive: 'no_configurado' });
    expect(c.find((x) => x.sistema === 'extraccion')!.detalle).toMatch(/Lectura automática pendiente de configuración/);
    expect(c.find((x) => x.sistema === 'invoice_manager')!.detalle).toMatch(/No hay sincronización continua/);
    expect((await e.pedir('POST', '/api/conexiones/whatalo/probar', {})).status).toBe(409);
    expect((await e.pedir('POST', '/api/whatalo/catalogo', {})).status).toBe(409);
    expect((await e.pedir('GET', '/api/oauth/onedrive/iniciar')).status).toBe(409);
    expect((await e.pedir('POST', '/api/conexiones/extraccion/probar', {})).status).toBe(409);
    // Ningún secreto aparece en la respuesta de conexiones
    const texto = JSON.stringify(c);
    expect(texto).not.toMatch(/wk_live_[A-Za-z0-9]{4}|sk-ant-[A-Za-z0-9]/);
  });

  it('OneDrive configurado: autorización oficial con PKCE y permisos mínimos', async () => {
    const e = await crearEntorno({ config: { microsoft: { clientId: 'id-app', clientSecret: 'secreto-app-123', tenant: 'common' } } });
    const est = (await e.pedir('GET', '/api/conexiones')).json.find((x: { sistema: string }) => x.sistema === 'onedrive');
    expect(est.estado).toBe('requiere_autorizacion');
    const r = await e.pedir('GET', '/api/oauth/onedrive/iniciar');
    expect(r.status).toBe(302);
    const url = new URL(String(r.headers.location));
    expect(url.host).toBe('login.microsoftonline.com');
    expect(url.searchParams.get('scope')).toBe('openid offline_access User.Read Files.Read');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('https://gestion.lunett.test/api/oauth/onedrive/callback');
    // Un "state" inventado se rechaza
    const cb = await e.pedir('GET', '/api/oauth/onedrive/callback?code=abc&state=falso');
    expect(cb.status).toBe(302);
    expect(String(cb.headers.location)).toMatch(/error=/);
  });
});

describe('WhatAlo (API simulada con la forma de la API oficial)', () => {
  async function entorno() {
    const sim = crearWhataloSimulado();
    const e = await crearEntorno({ fetch: sim.fetch, config: { whatalo: { apiKey: 'wk_test_clavedeprueba', baseUrl: 'https://api.whatalo.test/v1' } } });
    return { sim, e };
  }

  it('lee catálogo, conserva productos existentes y vincula por código', async () => {
    const { sim, e } = await entorno();
    const existente = sim.agregar({ name: 'Topo larimar', sku: 'LUN-TP-001', price: 900, slug: 'topo-larimar' });
    sim.agregar({ name: 'Producto sin SKU' });
    expect((await e.pedir('POST', '/api/conexiones/whatalo/probar', {})).json.cuenta.tienda).toBe('Lunett Studio');
    expect((await e.pedir('POST', '/api/whatalo/catalogo', {})).json).toMatchObject({ productos: 2, categorias: 1 });
    await e.pedir('PUT', '/api/whatalo/ajustes', { url_plantilla: 'https://www.lunettstudio.com/producto/{slug}' });
    await e.pedir('POST', '/api/productos', { codigo: 'LUN-TP-001', nombre: 'Topo' });
    const cat = (await e.pedir('GET', '/api/whatalo/catalogo')).json;
    expect(cat.sugerencias.find((s: { id: string }) => s.id === existente.id).codigo).toBe('LUN-TP-001');
    expect((await e.pedir('POST', '/api/whatalo/vincular', { codigo: 'LUN-TP-001', id_externo: existente.id })).status).toBe(200);
    const p = (await e.pedir('GET', '/api/productos/LUN-TP-001')).json;
    expect(p.externos[0]).toMatchObject({ sistema: 'whatalo', id_externo: existente.id, url: 'https://www.lunettstudio.com/producto/topo-larimar' });
    // El mismo producto remoto no puede vincularse a otro código
    await e.pedir('POST', '/api/productos', { codigo: 'OTRO' });
    expect((await e.pedir('POST', '/api/whatalo/vincular', { codigo: 'OTRO', id_externo: existente.id })).status).toBe(409);
    expect(sim.llamadas.filter((l) => l.startsWith('POST') || l.startsWith('PATCH') || l.startsWith('DELETE'))).toEqual([]);
  });

  it('crea un producto aprobado tras vista previa y aprobación manual; repetir no duplica', async () => {
    const { sim, e } = await entorno();
    await e.pedir('POST', '/api/whatalo/catalogo', {});
    await productoListo(e, 'LUN-NEW-1');
    const prop = (await e.pedir('POST', '/api/whatalo/proponer', {})).json;
    expect(prop).toHaveLength(1);
    expect(prop[0]).toMatchObject({ tipo: 'crear_producto', cambios: { name: 'Topo LUN-NEW-1', price: 950, sku: 'LUN-NEW-1', category_id: 'cat_1' } });
    expect(prop[0].cambios.main_image).toMatch(/^https:\/\/gestion\.lunett\.test\/publico\/fotos\//);
    expect(sim.productos.size).toBe(0); // nada se envía sin aprobación
    const op = await e.pedir('POST', `/api/sync/operaciones/${prop[0].operacion}/aprobar`, {});
    expect(op.json.estado).toBe('exitosa');
    expect(sim.productos.size).toBe(1);
    // Proponer otra vez: ya vinculado y sin diferencias
    const prop2 = (await e.pedir('POST', '/api/whatalo/proponer', {})).json;
    expect(prop2[0]).toMatchObject({ operacion: null, motivo: 'Sin diferencias con WhatAlo.' });
    expect((await e.pedir('POST', `/api/sync/operaciones/${prop[0].operacion}/ejecutar`, {})).json.estado).toBe('exitosa');
    expect(sim.productos.size).toBe(1);
  });

  it('respuesta incierta: comprueba en remoto antes de repetir la creación', async () => {
    const { sim, e } = await entorno();
    await productoListo(e, 'LUN-INC-1');
    const [p] = (await e.pedir('POST', '/api/whatalo/proponer', {})).json;
    sim.fallar('POST', /^\/products$/, 'red_despues'); // se crea, pero la respuesta se pierde
    const r1 = (await e.pedir('POST', `/api/sync/operaciones/${p.operacion}/aprobar`, {})).json;
    expect(r1.estado).toBe('incierta');
    expect(sim.productos.size).toBe(1);
    const panel = (await e.pedir('GET', '/api/panel')).json;
    expect(panel.errores_sincronizacion).toBe(1);
    const r2 = (await e.pedir('POST', '/api/sync/whatalo/reintentar', {})).json;
    expect(r2[0].estado).toBe('exitosa');
    expect(r2[0].resultado).toMatchObject({ verificado: true });
    expect(sim.productos.size).toBe(1); // no se duplicó
    expect(sim.llamadas.filter((l) => l === 'POST /products')).toHaveLength(1);
    const prod = (await e.pedir('GET', '/api/productos/LUN-INC-1')).json;
    expect(prod.externos[0].id_externo).toBe([...sim.productos.keys()][0]);
  });

  it('fallo antes de llegar y error de validación: solo se reintentan las fallidas', async () => {
    const { sim, e } = await entorno();
    await productoListo(e, 'LUN-A');
    await productoListo(e, 'LUN-B');
    const props = (await e.pedir('POST', '/api/whatalo/proponer', {})).json as { codigo: string; operacion: string }[];
    sim.fallar('POST', /^\/products$/, 422);
    const a = (await e.pedir('POST', `/api/sync/operaciones/${props[0].operacion}/aprobar`, {})).json;
    expect(a.estado).toBe('fallida');
    expect(a.error).toMatch(/rechazó los datos/);
    const b = (await e.pedir('POST', `/api/sync/operaciones/${props[1].operacion}/aprobar`, {})).json;
    expect(b.estado).toBe('exitosa');
    const posts = () => sim.llamadas.filter((l) => l === 'POST /products').length;
    const antes = posts();
    const re = (await e.pedir('POST', '/api/sync/whatalo/reintentar', {})).json;
    expect(re).toHaveLength(1); // solo la fallida
    expect(re[0].id).toBe(props[0].operacion);
    expect(re[0].estado).toBe('exitosa');
    expect(posts()).toBe(antes + 1);
    expect(sim.productos.size).toBe(2);
    const op = (await e.pedir('GET', '/api/sync/operaciones?sistema=whatalo')).json.find((o: { id: string }) => o.id === props[0].operacion);
    expect(op.intentos).toBe(2);
  });

  it('actualización de precio con detección de conflicto (sin sobrescritura silenciosa)', async () => {
    const { sim, e } = await entorno();
    await productoListo(e, 'LUN-C');
    const [p] = (await e.pedir('POST', '/api/whatalo/proponer', {})).json;
    await e.pedir('POST', `/api/sync/operaciones/${p.operacion}/aprobar`, {});
    const id = [...sim.productos.keys()][0];
    // Nuevo precio aprobado en la última compra
    const compras = (await e.pedir('GET', '/api/compras')).json;
    const l = (await e.pedir('GET', `/api/compras/${compras[0].id_compra}`)).json.lineas[0];
    await e.pedir('POST', `/api/compras/${compras[0].id_compra}/precios`, { precios: [{ id_linea_compra: l.id_linea_compra, precio_venta_final_cent: 99_000 }] });
    const [u] = (await e.pedir('POST', '/api/whatalo/proponer', {})).json;
    expect(u).toMatchObject({ tipo: 'actualizar_producto', cambios: { price: { antes: 950, despues: 990 } } });
    // Alguien cambia el precio directamente en WhatAlo mientras tanto
    sim.tocarRemoto(id, { price: 1000 });
    const r = (await e.pedir('POST', `/api/sync/operaciones/${u.operacion}/aprobar`, {})).json;
    expect(r.estado).toBe('conflicto');
    expect(sim.productos.get(id)!.price).toBe(1000);
    // Decisión explícita: forzar
    const f = (await e.pedir('POST', `/api/sync/operaciones/${u.operacion}/conflicto`, { accion: 'forzar' })).json;
    expect(f.estado).toBe('exitosa');
    expect(sim.productos.get(id)!.price).toBe(990);
  });

  it('existencias solo desde datos confirmados de Invoice Manager y como valor absoluto', async () => {
    const { sim, e } = await entorno();
    await productoListo(e, 'LUN-S');
    expect((await e.pedir('POST', '/api/whatalo/proponer-existencias', {})).status).toBe(400);
    const [p] = (await e.pedir('POST', '/api/whatalo/proponer', {})).json;
    await e.pedir('POST', `/api/sync/operaciones/${p.operacion}/aprobar`, {});
    const imp = await e.subir('/api/importaciones/im_existencias', [{ nombre: 's.csv', datos: Buffer.from('Code,Name,Stock\nLUN-S,Topo,4\n') }]);
    await e.pedir('PUT', `/api/importaciones/${imp.json.importacion.id}/mapeo`, { mapeo: { hoja: 'CSV', fila_encabezado: 1, columnas: { codigo: 0, nombre: 1, cantidad: 2 } }, fecha_corte: '2030-01-01T00:00' });
    await e.pedir('POST', `/api/importaciones/${imp.json.importacion.id}/aplicar`, {});
    const ex = (await e.pedir('POST', '/api/whatalo/proponer-existencias', {})).json;
    expect(ex.propuestas[0]).toMatchObject({ codigo: 'LUN-S', antes: 0, despues: 4 });
    const id = [...sim.productos.keys()][0];
    const r = (await e.pedir('POST', `/api/sync/operaciones/${ex.propuestas[0].operacion}/aprobar`, {})).json;
    expect(r.estado).toBe('exitosa');
    expect(sim.productos.get(id)!.stock_quantity).toBe(4);
    // Repetir no descuenta ni suma dos veces
    await e.pedir('POST', `/api/sync/operaciones/${ex.propuestas[0].operacion}/ejecutar`, {});
    expect(sim.productos.get(id)!.stock_quantity).toBe(4);
    expect((await e.pedir('POST', '/api/whatalo/proponer-existencias', {})).json.propuestas).toEqual([]);
  });

  it('no publica componentes auxiliares ni productos sin precio', async () => {
    const { e } = await entorno();
    await e.pedir('POST', '/api/productos', { codigo: 'CAD-1', nombre: 'Cadena', tipo: 'uso_interno' });
    await e.pedir('POST', '/api/productos', { codigo: 'SINPRECIO', nombre: 'X', publicar_web: true, estado: 'aprobado' });
    const r = (await e.pedir('POST', '/api/whatalo/proponer', { codigos: ['CAD-1', 'SINPRECIO'] })).json;
    expect(r.every((x: { operacion: string | null }) => x.operacion === null)).toBe(true);
    expect(r[0].motivo).toMatch(/componentes auxiliares no se publican/);
    expect(r[1].motivo).toMatch(/Sin precio vigente/);
  });

  it('los secretos no se filtran en errores guardados', async () => {
    const sim = crearWhataloSimulado();
    const clave = 'wk_live_SECRETO123456';
    const e = await crearEntorno({
      fetch: (async () => {
        throw new Error(`conexión rechazada usando ${clave}`);
      }) as unknown as typeof fetch,
      config: { whatalo: { apiKey: clave, baseUrl: 'https://api.whatalo.test/v1' } },
    });
    void sim;
    await e.pedir('POST', '/api/conexiones/whatalo/probar', {});
    const c = (await e.pedir('GET', '/api/conexiones')).json.find((x: { sistema: string }) => x.sistema === 'whatalo');
    expect(c.estado).toBe('error');
    expect(JSON.stringify(c)).not.toContain('SECRETO123456');
  });
});
