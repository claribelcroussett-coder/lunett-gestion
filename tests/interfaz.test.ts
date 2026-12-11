import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { construirApp } from '../src/server/app.js';
import { abrirBD } from '../src/server/db.js';
import { configPrueba } from './ayuda.js';

describe('Servicio de la interfaz web compilada', () => {
  it('sirve la aplicación, recursos añadidos después del arranque y 404 en recursos inexistentes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunett-web-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="raiz"></div>');
    const { app } = await construirApp({ config: configPrueba(), db: abrirBD(':memory:'), dirWeb: dir });
    await app.ready();
    // Un recurso compilado DESPUÉS de arrancar el servidor (nueva versión sin reinicio)
    fs.writeFileSync(path.join(dir, 'assets', 'nuevo.js'), 'console.log(1)');
    const js = await app.inject({ url: '/assets/nuevo.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toContain('javascript');
    for (const url of ['/', '/compras/12', '/productos/ABC-1']) {
      const r = await app.inject({ url });
      expect(r.statusCode).toBe(200);
      expect(r.body).toContain('raiz');
    }
    expect((await app.inject({ url: '/assets/no-existe.js' })).statusCode).toBe(404);
    // Las rutas de la API siguen protegidas
    expect((await app.inject({ url: '/api/panel' })).statusCode).toBe(401);
    await app.close();
  });
});
