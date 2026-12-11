import { describe, it, expect } from 'vitest';
import { crearEntorno, png } from './ayuda.js';
import { hashContrasena } from '../src/server/servicios/seguridad.js';

describe('Acceso privado a datos y documentos', () => {
  it('sin sesión no hay datos', async () => {
    const e = await crearEntorno();
    for (const url of ['/api/panel', '/api/compras', '/api/productos', '/api/conexiones', '/api/sync/operaciones']) {
      expect((await e.pedir('GET', url, undefined, { sinCookie: true })).status).toBe(401);
    }
  });

  it('las escrituras exigen la cabecera propia de la aplicación (CSRF)', async () => {
    const e = await crearEntorno();
    expect((await e.pedir('POST', '/api/compras', {}, { sinCsrf: true })).status).toBe(403);
  });

  it('solo la cuenta propietaria puede entrar', async () => {
    const e = await crearEntorno();
    e.ctx.db.prepare('INSERT INTO usuarios (email, nombre, password_hash) VALUES (?,?,?)').run('otra@persona.test', 'Otra', hashContrasena('otra-clave-larga-123'));
    const r = await e.app.inject({ method: 'POST', url: '/api/sesion', headers: { 'x-lunett': '1' }, payload: { email: 'otra@persona.test', contrasena: 'otra-clave-larga-123' } });
    expect(r.statusCode).toBe(401);
    const mal = await e.app.inject({ method: 'POST', url: '/api/sesion', headers: { 'x-lunett': '1' }, payload: { email: 'duena@lunett.test', contrasena: 'incorrecta' } });
    expect(mal.statusCode).toBe(401);
  });

  it('documentos: requieren sesión y enlace firmado vigente', async () => {
    const e = await crearEntorno();
    const r = await e.subir('/api/compras/factura', [{ nombre: 'f.png', datos: png(7) }]);
    const doc = (await e.pedir('GET', `/api/compras/${r.json.id_compra}`)).json.compra.documento_original;
    const { url } = (await e.pedir('GET', `/api/documentos/${doc}/enlace`)).json;
    expect((await e.pedir('GET', url)).status).toBe(200);
    expect((await e.pedir('GET', url, undefined, { sinCookie: true })).status).toBe(401);
    expect((await e.pedir('GET', `/api/archivos/${doc}`)).status).toBe(400);
    const caducado = url.replace(/e=\d+/, 'e=1000');
    expect((await e.pedir('GET', caducado)).status).toBe(403);
    const manipulado = url.replace(/f=[^&]+/, 'f=AAAA');
    expect((await e.pedir('GET', manipulado)).status).toBe(403);
    // El archivo no es accesible por ninguna ruta estática
    expect((await e.pedir('GET', `/archivos/factura/${doc}.png`, undefined, { sinCookie: true })).status).toBe(404);
  });

  it('cerrar sesión invalida la cookie', async () => {
    const e = await crearEntorno();
    await e.pedir('DELETE', '/api/sesion');
    expect((await e.pedir('GET', '/api/panel')).status).toBe(401);
  });

  it('el panel muestra solo datos reales (vacío al empezar)', async () => {
    const e = await crearEntorno();
    const p = (await e.pedir('GET', '/api/panel')).json;
    expect(p).toMatchObject({ facturas_pendientes_revision: 0, compras_confirmadas: 0, productos_total: 0, errores_sincronizacion: 0, inventario_actualizado: null });
  });
});
