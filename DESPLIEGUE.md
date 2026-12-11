# Publicar Lunett Gestión para usarla desde el celular

La aplicación necesita un servidor que esté encendido siempre y un **disco persistente**. Ahí se guardan la base de datos, las facturas originales y las fotos. Por eso no sirven los planes gratuitos que borran el disco al reiniciar.

El acceso queda privado:
- Solo entra la cuenta de `OWNER_EMAIL`, con contraseña.
- La conexión usa HTTPS, con la cookie de sesión marcada como segura y solo para el servidor.
- Las facturas y fotos se abren con enlaces firmados que vencen a los 5 minutos.
- Las claves de servicios se guardan como variables del alojamiento, nunca en el código.

## Opción recomendada: Railway (la más sencilla desde el celular)

### Costos (verifíquelos en railway.com/pricing antes de pagar)

| Plan | Precio | Disco máximo | Para qué sirve |
|---|---|---|---|
| **Trial** (prueba) | Gratis: 5 USD de crédito una sola vez, válido 30 días | 0,5 GB | Probar que todo funciona. Al terminar, el servicio se detiene. |
| **Hobby** | **5 USD al mes**, con 5 USD de consumo incluidos | 5 GB | Uso real. Solo se cobra aparte lo que pase de esos 5 USD. |

- El disco cuesta 0,15 USD por GB al mes y el tráfico de salida 0,05 USD por GB. Ambos salen de los 5 USD incluidos.
- Con el tamaño de Lunett se espera un total de **5 a 7 USD al mes**.
- Railway puede pedir una tarjeta, o el plan Hobby, antes de publicar. Revise lo que muestra la pantalla antes de aceptar.
- En **Workspace → Usage** puede poner un **límite de gasto** para no pagar de más.

### Pasos

Todo se hace desde el navegador del teléfono (Chrome o Safari). La página de Railway es más cómoda con el teléfono en horizontal.

1. **Cuenta:** entre en **railway.com** y elija **Login → Continue with GitHub**, con la misma cuenta donde está `lunett-gestion`. Acepte los términos.
2. **Proyecto:** toque **New Project → Deploy from GitHub repo**.
   - Si no aparece el repositorio, toque **Configure GitHub App** y autorice **solo** `lunett-gestion`.
   - Elija `lunett-gestion`. Railway detecta el `Dockerfile`.
   - El primer intento puede fallar porque aún faltan las variables. Es normal.
3. **Disco persistente** (aquí se guardan la base de datos, las facturas y las fotos):
   - En el lienzo del proyecto, toque **+ Create** (o **Add**) → **Volume**.
   - Conéctelo al servicio `lunett-gestion`.
   - En **Mount path** escriba exactamente **`/data`**.
   - Sin este disco, cada actualización borraría todos los datos.
4. **Variables:** abra el servicio → **Variables** → **New Variable**. Agregue solo estas tres:

   | Variable | Valor |
   |---|---|
   | `NODE_ENV` | `production` |
   | `OWNER_EMAIL` | su correo: es la única cuenta que podrá entrar |
   | `LUNETT_PASSWORD_INICIAL` | una contraseña nueva de **al menos 12 caracteres**, que no use en otro sitio |

   **No hace falta crear claves secretas.** En el primer arranque la aplicación genera `SESSION_SECRET` y `APP_ENCRYPTION_KEY` y las guarda en el disco `/data`, legibles solo por la aplicación. Si prefiere definirlas como variables, esas mandan.
5. **Dirección pública:** en el servicio, **Settings → Networking → Generate Domain**.
   - Si pregunta el puerto, escriba **3000**.
   - Obtendrá una dirección como `https://lunett-gestion-xxxx.up.railway.app`.
   - Agréguela como variable `APP_URL_PUBLICA`.
6. **Publicar:** toque **Deploy** (o **Apply changes**). En **Deployments → View logs** deben aparecer:
   - «Claves del servidor (…) guardadas en el disco de datos.»
   - «Cuenta inicial creada.»
7. **Entrar:** abra la dirección en el celular e inicie sesión con su correo y la contraseña inicial.
8. **Borre `LUNETT_PASSWORD_INICIAL`** de las variables y vuelva a publicar.
   - La cuenta ya existe y esa variable solo se usa la primera vez.
   - La contraseña sigue siendo la misma.
9. Opcional: en el menú del navegador, toque **«Añadir a pantalla de inicio»** para abrirla como una aplicación.

### Privacidad

- La dirección es pública, pero sin iniciar sesión solo se ve la pantalla de acceso. Todos los datos y documentos exigen su sesión, y el servidor solo acepta la cuenta de `OWNER_EMAIL`.
- La conexión es HTTPS, con certificado de Railway.
- El repositorio de GitHub sigue privado. Railway solo tiene acceso a `lunett-gestion`.
- No comparta la dirección ni la contraseña. Si la olvida, la recuperación se hace desde la consola del servicio (vea el README).

### Funcionamiento diario

- **Actualizaciones:** cada cambio que se sube a la rama `main` de GitHub se publica solo, y los datos de `/data` se conservan.
- **Respaldo:** use los **Backups** del volumen en Railway (pestaña del volumen → Backups), o ejecute `npm run respaldo` desde la consola del servicio. El respaldo incluye `claves-servidor.json`, necesario para restaurar las conexiones guardadas. Haga uno antes de cada actualización importante.
- **Problemas al arrancar:** si los registros dicen «Configuración incompleta», falta `OWNER_EMAIL`. Si dicen «permission denied» sobre `/data`, compruebe que el volumen esté montado en `/data`. La imagen ajusta los permisos del disco sola.

## Alternativas

- **Render:** un servicio web de pago (desde unos 7 USD al mes) con un **disco persistente** (0,25 USD por GB al mes) montado en `/data`. Los servicios gratuitos de Render no admiten disco. Se configura igual: desde el repositorio de GitHub, con el Dockerfile y las mismas variables.
- **Fly.io:** `fly launch` con el Dockerfile y `fly volumes create datos` montado en `/data`. Requiere tarjeta y la herramienta de línea de comandos, así que es más cómodo desde una computadora.
- **Una computadora propia encendida**, en la misma red Wi-Fi: siga «Instalación» del README con `HOST=0.0.0.0` y abra `http://IP-de-la-computadora:3000` en el teléfono. Funciona solo dentro de su casa o tienda, y sin HTTPS; por eso no se recomienda para facturas.

## Después de publicar

- **Importar el Excel:** Compras y facturas → Importar Excel de inventario.
- **OneDrive y Google Drive:** registre las aplicaciones con la URL de redirección `APP_URL_PUBLICA/api/oauth/…/callback` (vea el README).
- **Fotos hacia WhatAlo:** WhatAlo descarga las imágenes desde la dirección pública, así que esta función solo opera después de publicar.
