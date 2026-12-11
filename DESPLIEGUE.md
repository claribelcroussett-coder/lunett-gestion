# Publicar Lunett Gestión para usarla desde el celular

La aplicación necesita un servidor que esté encendido siempre y un **disco persistente**. Ahí se guardan la base de datos, las facturas originales y las fotos. Por eso no sirven los planes gratuitos que borran el disco al reiniciar.

El acceso queda privado:
- Solo entra la cuenta de `OWNER_EMAIL`, con contraseña.
- La conexión usa HTTPS, con la cookie de sesión marcada como segura y solo para el servidor.
- Las facturas y fotos se abren con enlaces firmados que vencen a los 5 minutos.
- Las claves de servicios se guardan como variables del alojamiento, nunca en el código.

## Opción recomendada: Railway (la más sencilla desde el celular)

**Qué necesita:**
- Una cuenta gratuita en **GitHub**, para guardar el código.
- Una cuenta en **Railway**, con tarjeta. El plan Hobby cuesta **5 USD al mes** e incluye 5 USD de consumo; el disco cuesta 0,15 USD por GB al mes. Con un negocio del tamaño de Lunett, el total debería rondar **5–7 USD al mes**. Antes de contratar, verifique los precios actuales en railway.com/pricing.

**Pasos** (todos se pueden hacer desde el navegador del teléfono):
1. **GitHub:** cree un repositorio **privado** vacío llamado `lunett-gestion` y suba el código. Lo más fácil es conectar GitHub a Claude en https://claude.ai/connect-github y pedirle a Claude que lo suba.
2. **Railway → New Project → Deploy from GitHub repo**: elija `lunett-gestion`. Railway detecta el `Dockerfile` solo.
3. En el servicio, abra **Settings → Volumes → Add Volume** con ruta de montaje **`/data`** y 1 GB para empezar.
4. En **Variables**, agregue:

   | Variable | Valor |
   |---|---|
   | `OWNER_EMAIL` | su correo (la única cuenta que podrá entrar) |
   | `LUNETT_PASSWORD_INICIAL` | una contraseña de al menos 12 caracteres (solo para el primer arranque) |
   | `SESSION_SECRET` | 64 caracteres al azar (por ejemplo, de un generador de contraseñas) |
   | `APP_ENCRYPTION_KEY` | 32 bytes en base64: `openssl rand -base64 32`, o pídale a Claude que se la genere |
   | `DATA_DIR` | `/data` (ya viene en la imagen; no hace falta cambiarlo) |
   | `APP_URL_PUBLICA` | la dirección `https://….up.railway.app` del paso 5 |
   | `ANTHROPIC_API_KEY`, `WHATALO_API_KEY`… | opcionales: solo cuando quiera activar esas conexiones |

5. En **Settings → Networking → Generate Domain** obtiene la dirección `https://lunett-gestion-xxxx.up.railway.app`. Ábrala en el celular y entre con su correo y la contraseña inicial.
6. **Borre `LUNETT_PASSWORD_INICIAL`** de las variables. Con la cuenta ya creada se ignora, pero es mejor no dejarla guardada.
7. Opcional: en el navegador del teléfono, use **«Añadir a pantalla de inicio»** para abrirla como una aplicación.

**Actualizaciones:** cada cambio que se suba a GitHub se publica solo. Los datos de `/data` se conservan.

**Respaldo:** desde la consola de Railway, ejecute `npm run respaldo` (vea el README) o use los respaldos de volumen de Railway. Haga uno antes de cada actualización importante.

## Alternativas

- **Render:** un servicio web de pago (desde unos 7 USD al mes) con un **disco persistente** (0,25 USD por GB al mes) montado en `/data`. Los servicios gratuitos de Render no admiten disco. Se configura igual: desde el repositorio de GitHub, con el Dockerfile y las mismas variables.
- **Fly.io:** `fly launch` con el Dockerfile y `fly volumes create datos` montado en `/data`. Requiere tarjeta y la herramienta de línea de comandos, así que es más cómodo desde una computadora.
- **Una computadora propia encendida**, en la misma red Wi-Fi: siga «Instalación» del README con `HOST=0.0.0.0` y abra `http://IP-de-la-computadora:3000` en el teléfono. Funciona solo dentro de su casa o tienda, y sin HTTPS; por eso no se recomienda para facturas.

## Después de publicar

- **Importar el Excel:** Compras y facturas → Importar Excel de inventario.
- **OneDrive y Google Drive:** registre las aplicaciones con la URL de redirección `APP_URL_PUBLICA/api/oauth/…/callback` (vea el README).
- **Fotos hacia WhatAlo:** WhatAlo descarga las imágenes desde la dirección pública, así que esta función solo opera después de publicar.
