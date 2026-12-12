# 4. Integraciones y configuración

«Implementado» significa que el código existe y tiene pruebas automáticas. «Verificado en real» significa que se probó contra el servicio verdadero. Ninguna integración externa, salvo GitHub, se ha verificado en real desde el desarrollo.

## Estado por servicio

| Servicio | Estado del código | Verificado en real | Qué falta |
|---|---|---|---|
| **GitHub** | Repositorio privado `lunett-gestion`, rama `main` | Sí: el código se sube ahí | — |
| **Railway** | Dockerfile, entrypoint que ajusta los permisos de `/data`, generación automática de claves, cuenta inicial sin consola | Parcial: la imagen se construyó y se arrancó localmente simulando Railway. La propietaria publicó y usa la aplicación desde el celular. **No hay acceso desde el desarrollo** a su panel, sus registros ni su base de datos, y no se ha comprobado qué commit está activo | Confirmar en Railway → Deployments que el último despliegue corresponde al último commit de `main` |
| **Anthropic (lectura de facturas)** | Implementado con salida JSON estructurada, modelo configurable y respaldo automático si el modelo principal rechaza un documento | No: depende de que la propietaria añada `ANTHROPIC_API_KEY` en Railway, y no se sabe si lo hizo | Clave de API con saldo |
| **Invoice Manager** (Simple Invoice Manager, de Tacktile) | No tiene API pública. Se trabaja **por archivos**: importar existencias y ventas exportadas (Excel o CSV) y generar el archivo de carga de productos sobre su **plantilla oficial** (subida por la propietaria y con columnas confirmadas) | No: no se ha recibido la plantilla oficial ni un archivo real exportado | Plantilla oficial de productos y un archivo de existencias real para ajustar la detección de columnas |
| **WhatAlo** (www.lunettstudio.com) | SDK oficial `@whatalo/plugin-sdk`: leer catálogo, vincular por código, crear, actualizar precio/descripción/fotos, fijar existencias. Todo con vista previa y aprobación manual; ante una respuesta incierta se comprueba en remoto antes de repetir | No: probado contra una API **simulada** con la forma de la oficial (`tests/whatalo-simulado.ts`) | `WHATALO_API_KEY` y una prueba real. Limitaciones de la API: no permite cambiar la categoría de un producto existente y no devuelve la URL pública (hay que indicar el patrón de URL de la tienda) |
| **OneDrive** | OAuth oficial de Microsoft con PKCE y permisos mínimos (`User.Read Files.Read offline_access`, solo lectura). Elegir el Excel y detectar cambios para abrir una nueva vista previa, **sin escribir en OneDrive** | No | Registrar la aplicación en Microsoft Entra ID (`MS_CLIENT_ID`, `MS_CLIENT_SECRET`) con la URL pública |
| **Google Drive** | OAuth con permiso `drive.readonly`: listar las imágenes de una carpeta e importarlas a la ficha de un producto | No | Registrar la aplicación en Google Cloud (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) |

En la pantalla *Conexiones* cada servicio muestra su estado real: «No configurado», «Conectado», «Error» o «Requiere autorización». También muestra las operaciones disponibles, los pasos manuales y la última sincronización. La aplicación no finge conexiones.

**Sin sincronización automática.** Toda operación externa queda en `operaciones_sync`:
- Pasa por «requiere aprobación» → «pendiente» → «exitosa», «fallida», «incierta» o «conflicto».
- Solo se reintentan las fallidas.
- Existe la opción de ejecutar en bloque las operaciones ya aprobadas de WhatAlo, pero la propietaria tiene que tocarla.

## Variables de entorno

Se configuran en **Railway → servicio → Variables**. En local van en un archivo `.env` (copia de `.env.example`), que **nunca** se sube a git.

| Variable | Obligatoria | Finalidad | Ejemplo ficticio |
|---|---|---|---|
| `NODE_ENV` | Sí en producción | `production` activa las cookies seguras y la validación de claves | `production` |
| `OWNER_EMAIL` | **Sí** | Única cuenta que puede entrar | `propietaria@ejemplo.com` |
| `LUNETT_PASSWORD_INICIAL` | Solo el primer arranque | Crea la cuenta de `OWNER_EMAIL` si no existe (mínimo 12 caracteres). Hay que borrarla después | `una-frase-larga-de-ejemplo` |
| `DATA_DIR` | Sí (el Dockerfile ya pone `/data`) | Carpeta de la base de datos, los documentos, las claves y los respaldos | `/data` |
| `PORT` | No (3000) | Puerto HTTP | `3000` |
| `HOST` | No (el Dockerfile pone `0.0.0.0`) | Interfaz de escucha | `0.0.0.0` |
| `APP_URL_PUBLICA` | Recomendada | URL pública con https y sin barra final. Necesaria para OAuth y para las fotos de WhatAlo. Si no coincide exactamente con la dirección real, el inicio de sesión responde «Origen no permitido» | `https://lunett-ejemplo.up.railway.app` |
| `SESSION_SECRET` | No | Firma de sesiones. Si falta, se genera y se guarda en `DATA_DIR/claves-servidor.json` | (no escribir valores reales) |
| `APP_ENCRYPTION_KEY` | No | Cifra los permisos de OAuth (32 bytes en base64). Si falta, se genera igual | (no escribir valores reales) |
| `EXTRACCION_PROVEEDOR` | Para la lectura automática | Debe ser exactamente `anthropic` | `anthropic` |
| `ANTHROPIC_API_KEY` | Para la lectura automática | Clave de la Consola de Anthropic | `sk-ant-…` (ficticio) |
| `EXTRACCION_MODELO` | No | Modelo de lectura; por defecto `claude-opus-5-5` | `claude-opus-5-5` |
| `WHATALO_API_KEY` | Para WhatAlo | Clave de la tienda, con permisos de productos, categorías e inventario | `wk_live_…` (ficticio) |
| `WHATALO_API_URL` | No | Por defecto `https://api.whatalo.com/v1` | |
| `MS_CLIENT_ID`, `MS_CLIENT_SECRET` | Para OneDrive | Aplicación registrada en Microsoft Entra ID | |
| `MS_TENANT` | No | `common` (por defecto), `consumers` o el id de la organización | `common` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Para Google Drive | Aplicación registrada en Google Cloud | |

**Direcciones de retorno de OAuth** (se registran en cada proveedor):
- `APP_URL_PUBLICA/api/oauth/onedrive/callback`
- `APP_URL_PUBLICA/api/oauth/google_drive/callback`

**Reglas sobre secretos:**
- Nunca en el repositorio, los registros, el chat ni esta documentación.
- `.gitignore` y `.dockerignore` excluyen `.env`, `*.db` y `datos/`.
- `DATA_DIR/claves-servidor.json` contiene secretos: vive solo en el disco del servidor y en sus respaldos.

## GitHub y Railway

- Repositorio privado `lunett-gestion` en la cuenta de GitHub de la propietaria, rama `main`.
- Railway está conectado a ese repositorio y **publica automáticamente cada commit que llega a `main`**. Por eso un commit en `main` llega a producción sin más pasos.
- Trabajar en una rama aparte si un cambio no debe publicarse todavía.

## Pendientes detallados de WhatAlo y de la exportación de compras a Invoice Manager

Están en [`CONTINUIDAD.md`](../CONTINUIDAD.md), en las secciones «Exportar una compra confirmada a Simple Invoice Manager» y «WhatAlo: qué falta». Ambas tareas tienen prioridad sobre el rediseño visual.
