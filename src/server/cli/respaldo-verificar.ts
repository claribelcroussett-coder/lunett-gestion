/**
 * Verifica un respaldo ZIP de Lunett Gestión sin restaurarlo.
 * Uso: npm run respaldo:verificar -- ./respaldo-lunett.zip
 */
import { verificarRespaldoZip } from '../servicios/respaldo.js';

const ruta = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!ruta) {
  console.error('Indique el archivo: npm run respaldo:verificar -- ./respaldo-lunett.zip');
  process.exit(1);
}
const v = await verificarRespaldoZip(ruta);
const m = v.manifiesto;
console.log(v.ok ? 'RESPALDO CORRECTO' : 'RESPALDO CON ERRORES');
if (m) console.log(`  creado ${m.creado_en} · versión ${m.version_aplicacion} · ${m.archivos.length} archivo(s) · claves incluidas: ${m.incluye_claves ? 'sí' : 'no'}`);
console.log(`  integridad de la base: ${v.resumen.integridad_base ?? '—'} · archivos comprobados: ${v.resumen.archivos_verificados}`);
for (const [t, n] of Object.entries(v.resumen.tablas)) if (['compras', 'lineas_compra', 'productos', 'fotos', 'documentos', 'movimientos_inventario', 'existencias', 'colecciones'].includes(t)) console.log(`  ${t}: ${n}`);
for (const a of v.avisos) console.log(`  Aviso: ${a}`);
for (const e of v.errores) console.log(`  ERROR: ${e}`);
if (!v.ok) process.exit(1);
