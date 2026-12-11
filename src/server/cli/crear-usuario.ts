/**
 * Crea (o restablece la contraseña de) la cuenta propietaria.
 * Uso: npm run usuario:crear -- --email tu@correo.com --nombre "Tu nombre"
 * La contraseña se pide por la terminal (o LUNETT_PASSWORD para automatizar); nunca se pasa como argumento.
 */
import path from 'node:path';
import readline from 'node:readline';
import { leerConfig } from '../config.js';
import { abrirBD } from '../db.js';
import { hashContrasena } from '../servicios/seguridad.js';

const args = process.argv.slice(2);
const arg = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const config = leerConfig();
const email = (arg('email') ?? config.emailPropietaria ?? '').toLowerCase();
const nombre = arg('nombre') ?? 'Propietaria';
if (!email) {
  console.error('Indique --email o defina OWNER_EMAIL.');
  process.exit(1);
}
if (config.emailPropietaria && config.emailPropietaria !== email) {
  console.error(`OWNER_EMAIL es ${config.emailPropietaria}: solo esa cuenta tiene acceso.`);
  process.exit(1);
}

async function pedir(pregunta: string): Promise<string> {
  if (process.env.LUNETT_PASSWORD) return process.env.LUNETT_PASSWORD;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const salida = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
  salida._writeToOutput = (s: string) => salida.output.write(s.startsWith(pregunta) ? s : '*');
  return new Promise((ok) => rl.question(pregunta, (r) => { rl.close(); process.stdout.write('\n'); ok(r); }));
}

const c1 = await pedir('Contraseña (mínimo 12 caracteres): ');
if (c1.length < 12) {
  console.error('La contraseña debe tener al menos 12 caracteres.');
  process.exit(1);
}
if (!process.env.LUNETT_PASSWORD && c1 !== (await pedir('Repita la contraseña: '))) {
  console.error('Las contraseñas no coinciden.');
  process.exit(1);
}
const db = abrirBD(path.join(config.dirDatos, 'lunett.db'));
db.prepare(`INSERT INTO usuarios (email, nombre, password_hash) VALUES (?,?,?) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash, nombre=excluded.nombre, activo=1`).run(email, nombre, hashContrasena(c1));
db.prepare('DELETE FROM sesiones WHERE usuario_id = (SELECT id FROM usuarios WHERE email = ?)').run(email);
console.log(`Cuenta lista: ${email}`);
