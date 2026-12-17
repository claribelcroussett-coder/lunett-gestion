# 5. Instalación y operación

## Ejecutar en local

Requisitos: Node.js 22 o superior y npm. Linux, macOS o Windows con WSL.

```bash
git clone <url-del-repositorio-privado> lunett-gestion
cd lunett-gestion
npm ci
cp .env.example .env        # completar con valores de prueba; OWNER_EMAIL ficticio, p. ej. prueba@ejemplo.com
npm run build               # compila la interfaz en dist/web
npm run migrar              # crea DATA_DIR/lunett.db (por defecto ./datos)
npm run usuario:crear -- --email prueba@ejemplo.com --nombre "Prueba"   # pide la contraseña por la terminal
npm run dev                 # servidor en http://127.0.0.1:3000 con recarga
# opcional, interfaz con recarga en caliente:
npm run dev:web             # http://127.0.0.1:5173, redirige /api al servidor
```

- En desarrollo sin `SESSION_SECRET` ni `APP_ENCRYPTION_KEY`, el servidor las genera en `DATA_DIR/claves-servidor.json`.
- Datos de prueba: importe una **copia** del Excel en *Compras y facturas → Importar Excel de inventario*. Nunca use la base de producción en local.

## Pruebas

```bash
npm test                    # vitest: 136 pruebas
npx tsc -p tsconfig.json --noEmit
npm run build
```

Detalle en [07-validacion.md](07-validacion.md).

## Docker

El `Dockerfile` tiene dos etapas:

1. **Compilación.** `npm ci --ignore-scripts && npm rebuild esbuild`:
   - Evita que se recompile `better-sqlite3`, que trae binarios listos y fallaba sin Python en la imagen *slim*.
   - Después compila la interfaz y comprueba los tipos.
2. **Imagen final.** `node:22-bookworm-slim`, con `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3000` y `DATA_DIR=/data`:
   - Al construirse, comprueba que la base de datos abre.
   - `docker-entrypoint.sh` ajusta el propietario de `/data` y ejecuta la aplicación como el usuario `node`.
   - Incluye un *healthcheck*.

Para probarla en local:

```bash
docker build -t lunett .
docker run -p 3000:3000 -v lunett-datos:/data \
  -e OWNER_EMAIL=prueba@ejemplo.com -e LUNETT_PASSWORD_INICIAL=una-frase-larga-de-ejemplo lunett
```

## Railway (producción)

Pasos detallados para hacerlo desde el celular en [`../DESPLIEGUE.md`](../DESPLIEGUE.md). Resumen:

1. *New Project → Deploy from GitHub repo* → `lunett-gestion`. Railway detecta el Dockerfile.
2. **Volumen** montado exactamente en `/data`. Sin él, cada despliegue borra la base de datos, las facturas y las fotos.
3. **Variables:** `NODE_ENV=production`, `OWNER_EMAIL` y, solo la primera vez, `LUNETT_PASSWORD_INICIAL`.
4. **Dominio:** *Settings → Networking → Generate Domain*, con puerto 3000. Después, añadir `APP_URL_PUBLICA` con esa dirección exacta.
5. Comprobar los registros: «Claves del servidor … guardadas» y «Cuenta inicial creada». Luego borrar `LUNETT_PASSWORD_INICIAL`.
6. Cada commit en `main` se publica solo. Las migraciones pendientes se aplican al arrancar.

**Costo orientativo** (comprobar en railway.com/pricing): plan Hobby de 5 USD al mes con 5 USD de consumo incluido. Se esperan unos 5 a 7 USD al mes.

## Autenticación

- Solo existe la cuenta de `OWNER_EMAIL`. El inicio de sesión rechaza cualquier otro correo.
- **Restablecer la contraseña:**
  - En local o con consola: `npm run usuario:crear -- --email <correo>`. Vuelve a pedir la contraseña.
  - En Railway: desde la consola del servicio, con el mismo comando.
- Las sesiones se guardan en la tabla `sesiones`. Cerrar sesión invalida la cookie.

## Copias de seguridad y restauración

**Qué hay que respaldar:** todo `DATA_DIR`.
- `lunett.db` (más sus archivos `-wal` y `-shm` mientras la aplicación corre).
- `archivos/`: facturas, fotos, Excel y exportaciones.
- `claves-servidor.json`: sin ella no se pueden descifrar las conexiones OAuth guardadas.

**Cómo respaldar:**
- `npm run respaldo` hace una copia consistente en caliente de la base (API de backup de SQLite), copia `archivos/` y `claves-servidor.json`, y comprueba la integridad.
  - Destino por defecto: `DATA_DIR/respaldos/AAAA-MM-DD-HH-MM/`.
  - Con `-- --destino /otra/ruta` se guarda fuera del disco.
- En Railway también se pueden usar los **Backups del volumen**.

**Cómo restaurar:**
1. Detener la aplicación.
2. Copiar dentro de `DATA_DIR` los archivos `lunett.db`, `archivos/` y `claves-servidor.json` del respaldo, reemplazando los actuales. Antes, guardar una copia de lo que se reemplaza.
3. Arrancar la aplicación.

**Antes de cualquier cambio de código que toque datos**, haga un respaldo.

## Proveedor y modelo de IA para leer facturas

- **Implementado:** solo Anthropic (`src/server/servicios/extraccion.ts`).
  - Envía el PDF o la imagen y pide una salida JSON validada con zod.
  - Esfuerzo `medium`; hasta 16000 tokens de salida.
  - Usa el respaldo del servidor (`fallbacks: 'default'`, beta `server-side-fallback-2026-07-01`) por si el modelo principal rechaza un documento.
- **Cambiar de modelo:** definir `EXTRACCION_MODELO` con otro identificador de modelo de Claude y volver a desplegar. Por defecto es `claude-opus-5-5`.
- **Cambiar de proveedor:**
  - Implementar otra función con la misma firma `Extractor`, que devuelva `{ estado: 'completada', datos, modelo }` o `{ estado: 'fallida', error }` con el esquema `FacturaExtraida`.
  - Seleccionarla según `EXTRACCION_PROVEEDOR` en `extraccion.ts`.
  - Las pruebas usan un extractor simulado (`crearEntorno({ extractor })`).
- **Qué consume API (cuesta dinero):**
  - Subir una factura con la lectura configurada.
  - «Leer de nuevo», que además **reemplaza las líneas del borrador**.
  - Nada más: recalcular, guardar, aprobar, confirmar, buscar códigos, inventario y exportaciones **no** usan la API.
- **Cómo se evitan lecturas repetidas:**
  - Subir de nuevo el mismo archivo (misma huella SHA-256) mientras su borrador existe abre el borrador existente, sin leer otra vez.
  - Cambiar valores del borrador recalcula en local.
  - Una foto mayor que el límite del servicio (5 MB) no se envía si no hay copia reducida, y se ofrece la entrada manual.

## Respaldos

El procedimiento completo (descargar el volumen de Railway sin el plan Pro, ZIP verificado, restauración segura y respaldo automático antes de migrar) está en [`09-respaldos.md`](09-respaldos.md).
