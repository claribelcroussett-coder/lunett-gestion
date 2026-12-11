import path from 'node:path';
import crypto from 'node:crypto';
import { completarClavesServidor, leerConfig, validarConfigProduccion } from './config.js';
import { construirApp } from './app.js';
import { hashContrasena } from './servicios/seguridad.js';

const config = leerConfig();
if (config.entorno === 'production') {
  const generadas = completarClavesServidor(config, crypto);
  if (generadas.length) console.log(`Claves del servidor (${generadas.join(', ')}) guardadas en el disco de datos.`);
  const errores = validarConfigProduccion(config);
  if (errores.length) {
    console.error('Configuración incompleta:\n- ' + errores.join('\n- '));
    process.exit(1);
  }
}
const { app, ctx } = await construirApp({ config, dirWeb: path.resolve('dist/web') });

// Primer arranque en un alojamiento sin consola: si todavía no hay ninguna cuenta y se definió
// LUNETT_PASSWORD_INICIAL, se crea la cuenta de OWNER_EMAIL. Con una cuenta ya creada se ignora
// (no cambia contraseñas); bórrela del panel del alojamiento después del primer inicio de sesión.
const inicial = process.env.LUNETT_PASSWORD_INICIAL;
const hayCuentas = (ctx.db.prepare('SELECT count(*) n FROM usuarios').get() as { n: number }).n > 0;
if (inicial && !hayCuentas) {
  if (!config.emailPropietaria) console.error('LUNETT_PASSWORD_INICIAL requiere OWNER_EMAIL.');
  else if (inicial.length < 12) console.error('LUNETT_PASSWORD_INICIAL debe tener al menos 12 caracteres: no se creó la cuenta.');
  else {
    ctx.db.prepare('INSERT INTO usuarios (email, nombre, password_hash) VALUES (?,?,?)').run(config.emailPropietaria, 'Propietaria', hashContrasena(inicial));
    console.log('Cuenta inicial creada. Borre LUNETT_PASSWORD_INICIAL de la configuración del alojamiento.');
  }
} else if (inicial) console.log('LUNETT_PASSWORD_INICIAL se ignora: la cuenta ya existe. Puede borrarla de la configuración.');

await app.listen({ port: config.puerto, host: config.host });
