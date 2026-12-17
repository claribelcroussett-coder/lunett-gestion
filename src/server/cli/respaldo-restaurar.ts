/**
 * Restaura un respaldo ZIP verificado en una carpeta de datos. Detenga la aplicación antes.
 * Uso: npm run respaldo:restaurar -- ./respaldo-lunett.zip --destino ./datos [--reemplazar]
 * Con --reemplazar, los datos actuales se apartan en «<destino>-antes-de-restaurar-<fecha>» (no se borran).
 */
import path from 'node:path';
import { restaurarRespaldoZip } from '../servicios/respaldo.js';

const i = process.argv.indexOf('--destino');
const destino = i >= 0 ? path.resolve(process.argv[i + 1]) : null;
const zip = process.argv.slice(2).find((a, k, arr) => !a.startsWith('--') && arr[k - 1] !== '--destino');
if (!zip || !destino) {
  console.error('Uso: npm run respaldo:restaurar -- ./respaldo-lunett.zip --destino ./datos [--reemplazar]');
  process.exit(1);
}
try {
  const r = await restaurarRespaldoZip(zip, destino, { reemplazar: process.argv.includes('--reemplazar') });
  console.log(`Restaurado en ${destino}.`);
  if (r.apartado) console.log(`Los datos que había quedaron en ${r.apartado}.`);
  if (!r.verificacion.manifiesto?.incluye_claves) console.log('El respaldo no incluía las claves del servidor: las conexiones con OneDrive o Google Drive habrá que autorizarlas de nuevo.');
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
