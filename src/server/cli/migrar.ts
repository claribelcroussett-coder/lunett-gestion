import path from 'node:path';
import { leerConfig } from '../config.js';
import { abrirBD, migrar } from '../db.js';

const config = leerConfig();
const db = abrirBD(path.join(config.dirDatos, 'lunett.db'));
const nuevas = migrar(db);
console.log(nuevas.length ? `Migraciones aplicadas: ${nuevas.join(', ')}` : 'La base de datos está al día.');
