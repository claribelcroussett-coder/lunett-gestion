# 9. Respaldos y restauración

Documento del 17/12/2026.

**Estado:** la propietaria hizo el respaldo independiente de producción con la sección 1 el 17/12/2026: integridad OK, 603 productos, 97 compras, 800 líneas, 19 proveedores, 3 fotos, 40 ventas, 6 documentos, 30 tablas. Guardó el ZIP en su computadora y en OneDrive. Después, la rama `respaldos-zip` se unió a `main`. Desde entonces, los respaldos se descargan en Configuración → Respaldos (sección 2).

## Qué guarda la aplicación y dónde

Todo vive en la carpeta de datos (`DATA_DIR`; en Railway, el volumen montado en `/data`):

| Ruta | Contenido |
|---|---|
| `lunett.db` (+ `lunett.db-wal`, `lunett.db-shm`) | Base de datos: compras, líneas, productos, precios, inventario, catálogo, colecciones, configuración, auditoría |
| `archivos/` | Documentos privados: facturas, fotos, logotipo, portadas, Excel importados, exportaciones |
| `claves-servidor.json` | Claves internas (sesión y cifrado). Sensibles |
| `respaldos/` | Copias automáticas de la base antes de cada migración |
| `cache-imagenes/` | Versiones optimizadas de las fotos (se regeneran solas; no hace falta respaldarlas) |

## 1. Respaldo independiente sin el plan Pro (antes de cualquier despliegue nuevo)

El plan Trial no tiene «Backups» en el panel, pero la consola oficial de Railway (Railway CLI) puede **descargar el volumen completo** a una computadora.

> **No verificado contra Railway:** no tengo acceso a su cuenta, y desde el entorno de desarrollo no se pudo abrir la documentación web de Railway. Los comandos salen del código fuente oficial de la consola (`github.com/railwayapp/cli`, versión 5.90). Según el foro de Railway, los comandos de archivos del volumen necesitan que el servicio esté en marcha: hágalo mientras la aplicación funciona.

En una computadora (macOS, Windows o Linux):

1. **Instale la consola:**
   - con Node.js instalado: `npm install -g @railway/cli`;
   - o, en macOS o Linux: `bash <(curl -fsSL railway.com/install.sh) -y`.
2. **Inicie sesión y elija el proyecto:**
   - `railway login`: abre el navegador para entrar con su cuenta;
   - `railway link`: elija el proyecto y el servicio **lunett-gestion**.
3. **Vea el nombre del volumen:** `railway volume list`.
4. **Descargue todo el volumen**, de preferencia cuando nadie esté usando la aplicación:
   ```
   railway volume files --volume <NOMBRE-DEL-VOLUMEN> download / ./respaldo-railway-2026-12-17
   ```
   Se descarga la carpeta completa: `lunett.db` con sus archivos `-wal` y `-shm`, `archivos/`, `claves-servidor.json`, `respaldos/` y `cache-imagenes/`. Si la carpeta local ya existe, el comando se detiene. Use otro nombre o `--overwrite`.
5. **Conviértalo en un ZIP verificado** con el proyecto descargado de GitHub:
   ```
   git checkout respaldos-zip
   npm ci
   npm run respaldo:zip -- --datos ./respaldo-railway-2026-12-17 --salida ./respaldo-lunett-2026-12-17.zip
   ```
   - El comando **no modifica** la carpeta descargada: copia la base a una carpeta temporal e incorpora ahí los cambios pendientes del `-wal`.
   - Comprueba la integridad de la base y la huella de cada archivo, y muestra cuántas compras, productos, fotos y movimientos contiene.
   - Agregue `--claves` si quiere incluir `claves-servidor.json`.
6. **Guarde el ZIP en dos lugares privados**, por ejemplo la computadora y un disco o nube personal. Guarde también la carpeta descargada hasta comprobar el ZIP.

Si la consola no funciona en el plan Trial, la alternativa es la opción 2. Antes de desplegar, revise lo que dice al final de este documento.

## 2. Respaldo desde la aplicación (Configuración → Respaldos)

Disponible desde que Railway despliega la versión que une `respaldos-zip` a `main` (17/12/2026). Esa versión **no trae migraciones**: no cambia la estructura ni los datos.

- **«Descargar respaldo completo (ZIP)»** genera el ZIP en una carpeta temporal del contenedor, **lo verifica entero** y lo entrega.
  - **Contenido:** `lunett.db` (copia consistente hecha con la API de respaldo de SQLite, aunque la aplicación esté en uso), `archivos/` (facturas, fotos, logotipo, portadas, Excel), `manifiesto.json` (fecha, versión, migraciones, filas por tabla, huella SHA-256 de cada archivo) y `LEEME.txt`.
  - **Claves:** `claves-servidor.json` solo se incluye si se marca la opción. Hace falta únicamente para conservar las conexiones con OneDrive o Google Drive. Sin las claves, todo lo demás se restaura igual.
  - **No incluye** la caché de imágenes (se regenera) ni las copias automáticas previas a migraciones (se descargan aparte en la misma sección).
- **Datos:** crear el respaldo no cambia ningún dato del negocio. Solo anota la fecha del último respaldo y deja un registro en la auditoría.
- **«Copias automáticas antes de migraciones»:** lista las copias de `respaldos/` y permite descargarlas.
- **«Comprobar un respaldo»:** sube un ZIP y lo verifica sin restaurar nada.
- **Espacio:** la sección muestra lo que ocupa cada parte del disco. En Trial, el volumen es de 0.5 GB.
- **Seguridad:** todas estas rutas exigen sesión (`/api/respaldos/*`). Las pruebas comprueban que sin sesión responden 401.

## 3. Verificación de un respaldo

- **Con la consola:** `npm run respaldo:verificar -- ./respaldo-lunett.zip`. Responde «RESPALDO CORRECTO» o la lista de errores.
- **En la aplicación:** Configuración → Respaldos → «Comprobar un respaldo».
- **Qué se comprueba:**
  - que esté el manifiesto;
  - que cada archivo exista y coincida en tamaño y huella SHA-256;
  - que la base pase `PRAGMA integrity_check`;
  - que la cantidad de filas de cada tabla coincida con el manifiesto.
- **Qué se avisa:** los documentos registrados que no tenían archivo en el servidor.
- **Probado:** un ZIP con un solo archivo alterado se detecta («no coincide con su huella»), y un archivo que no es ZIP se rechaza.

## 4. Restauración segura

**Principios:**
1. Antes de restaurar, saque un respaldo del estado actual.
2. Restaure primero en una carpeta nueva y compruebe.
3. Nunca sobrescriba en silencio.

**En una computadora (prueba o recuperación):**
```
npm run respaldo:restaurar -- ./respaldo-lunett.zip --destino ./datos-restaurados
DATA_DIR=./datos-restaurados npm start
```
- **Verificación previa:** el ZIP se verifica antes. Si tiene errores, no se restaura nada.
- **Carpeta con datos:** si el destino ya tiene datos, se detiene. Con `--reemplazar`, los datos actuales se **apartan** en `<destino>-antes-de-restaurar-<fecha>`; no se borran.
- **Comprobación final:** al terminar, comprueba la integridad de la base restaurada.
- **Probado:** la aplicación arranca sobre lo restaurado con las mismas compras, productos, fotos, logotipo y configuración (`tests/respaldos.test.ts`).

**En Railway (procedimiento propuesto, no probado en Railway):**
1. **Respaldo del estado actual:** descargue el volumen con la sección 1.
2. **Restauración local:** restaure en local en `./restaurar` y compruebe que todo esté bien, abriendo la aplicación local.
3. **Momento:** elija un momento sin uso.
4. **Borre los archivos de diario** de la base del volumen:
   ```
   railway volume files --volume <VOLUMEN> delete /lunett.db-wal --yes
   railway volume files --volume <VOLUMEN> delete /lunett.db-shm --yes
   ```
5. **Suba la base y los documentos:**
   ```
   railway volume files --volume <VOLUMEN> upload ./restaurar/lunett.db /lunett.db --overwrite
   railway volume files --volume <VOLUMEN> upload ./restaurar/archivos /archivos --overwrite
   ```
   Si el ZIP incluía las claves, suba también `./restaurar/claves-servidor.json`.
6. **Reinicie el servicio** en el panel (Restart o Redeploy) para que la aplicación abra la base restaurada.
7. **Compruebe** en la aplicación compras, productos y fotos.

**Riesgo:** mientras se suben los archivos, la aplicación sigue en marcha. Si alguien la usa en ese momento, puede escribir sobre la base. Por eso se hace sin uso y se reinicia justo después. Si algo sale mal, el respaldo del paso 1 permite volver atrás.

## 5. Respaldo automático antes de migraciones

- **Cuándo:** al arrancar, `abrirBD` revisa si hay migraciones pendientes. Si la base ya tiene datos, primero guarda una copia completa y consistente (`VACUUM INTO`) en `respaldos/antes-de-migrar_<fecha>_<migración>.db` y **después** migra.
- **Si la copia falla:** no se migra y la aplicación no arranca, así que los datos quedan como estaban.
- **Sin migraciones pendientes:** no se hace copia.
- **Pruebas** (`tests/respaldos.test.ts`, `tests/catalogo-digital.test.ts`):
  - arrancar con una migración pendiente crea la copia de *antes* y luego migra;
  - un segundo arranque no copia;
  - si la copia no se puede crear, no se migra.
- **Copias reales:** las de 009 y 010 se crearon en una copia local de sus datos. En Railway se habrán creado cuando se desplegó `c24d4f5` o `884d170`, si se desplegaron.
- **Límite:** estas copias están **en el mismo volumen**. No reemplazan un respaldo descargado: si el volumen se pierde, se pierden con él. Además ocupan espacio: cada una pesa lo que la base.

## Historial: antes de unir `respaldos-zip` a `main` (hecho el 17/12/2026)

1. **Versión publicada:** confirme qué versión muestra el menú de la aplicación.
   - Si dice `884d170`, las migraciones 009 y 010 ya se aplicaron y el despliegue de `respaldos-zip` no migra nada.
   - Si dice otra versión anterior, al desplegar se aplicarán 009 y 010, con copia automática previa.
2. **Respaldo independiente:** tenga primero el respaldo de la sección 1.
3. **Unir la rama:** solo entonces una la rama, en GitHub o con Claude.
