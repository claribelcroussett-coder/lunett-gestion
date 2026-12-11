import path from 'node:path';
import { leerConfig, validarConfigProduccion } from './config.js';
import { construirApp } from './app.js';

const config = leerConfig();
if (config.entorno === 'production') {
  const errores = validarConfigProduccion(config);
  if (errores.length) {
    console.error('Configuración incompleta:\n- ' + errores.join('\n- '));
    process.exit(1);
  }
}
const { app } = await construirApp({ config, dirWeb: path.resolve('dist/web') });
await app.listen({ port: config.puerto, host: config.host });
