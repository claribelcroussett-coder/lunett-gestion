# Continuidad de Lunett Gestión

Punto de entrada para cualquier desarrollador o IA que continúe el proyecto sin el chat original.

- **Código documentado:** commit `d0c9e43` (rama `main`, 11/12/2026, 23:26 UTC).
- **Documentación:** 12/12/2026.
- **Estado de las pruebas:** 97 de 97 pasan.

## Qué leer primero

1. **Este archivo**: resumen, reglas que no se pueden romper y mensaje de traspaso.
2. [`docs/02-reglas-de-negocio.md`](docs/02-reglas-de-negocio.md): la fórmula vigente, qué no se toca y las reglas antiguas que **no** hay que volver a aplicar.
3. [`docs/06-estado-y-pendientes.md`](docs/06-estado-y-pendientes.md): qué está hecho, qué no, errores conocidos y próximos pasos.
4. [`docs/01-funcionamiento.md`](docs/01-funcionamiento.md): objetivo y flujo completo de una factura.
5. [`docs/03-arquitectura-y-datos.md`](docs/03-arquitectura-y-datos.md): tecnologías, carpetas, base de datos y qué acciones escriben datos.
6. [`docs/04-integraciones-y-configuracion.md`](docs/04-integraciones-y-configuracion.md): estado real de cada servicio y variables de entorno.
7. [`docs/05-instalacion-y-operacion.md`](docs/05-instalacion-y-operacion.md): ejecución local, Docker, Railway, respaldos y modelo de IA.
8. [`docs/07-validacion.md`](docs/07-validacion.md): pruebas y ejemplos ficticios.
9. Referencia complementaria:
   - [`README.md`](README.md): instalación detallada, lectura del Excel y uso.
   - [`DESPLIEGUE.md`](DESPLIEGUE.md): publicar en Railway paso a paso desde el celular.

Si un documento y el código no coinciden, **manda el código**. Hay que corregir el documento y avisar a la propietaria.

## Resumen en cinco líneas

Aplicación web privada (Node 22, Fastify, SQLite, React) para Lunett Studio. Sirve para:

- cargar facturas de compra una sola vez;
- calcular costos y precios sugeridos con trazabilidad;
- aprobar precios y asignar códigos Lunett;
- llevar el inventario.

Está publicada en Railway desde la rama `main`, con los datos en un volumen montado en `/data`. Las integraciones externas (Anthropic, WhatAlo, OneDrive y Google Drive) están implementadas, pero **no verificadas contra los servicios reales**. Invoice Manager no tiene API: se trabaja por archivos.

## Reglas que no se pueden romper

1. **No modificar registros existentes** (compras, líneas, productos, costos, precios, cantidades ni inventario) sin un pedido expreso de la propietaria. No hacer recálculos, correcciones ni migraciones de datos. Las migraciones solo **agregan** columnas o tablas.
2. **Consultar no guarda.** Solo escriben las acciones de la propietaria (editar, «Guardar y recalcular», aprobar, confirmar, etc.).
3. Las compras **confirmadas** e **históricas** quedan congeladas. Cada compra conserva su versión de fórmula (`compras.formula_precio`).
4. **Nada automático:** no asignar códigos, no aprobar precios, no confirmar compras y no sincronizar con servicios externos sin aprobación.
5. El precio sugerido **no** sustituye al precio final aprobado. No se aplica redondeo comercial.
6. Fechas siempre en **día/mes/año**.
7. Antes de cambiar algo que afecte datos existentes, **identificar los registros afectados y preguntar**.
8. **Secretos:** nunca en el repositorio, los registros, el chat ni la documentación.
9. Cada commit en `main` se publica solo en Railway. Probar antes de subir y hacer un respaldo antes de cambios que toquen datos.

## Fórmula vigente (versión 3)

```
Costo unitario = costo neto de compra + impuesto de compra del proveedor no incluido en el precio
Base           = costo unitario × 2
Sugerido       = base + envío unitario + empaque unitario + base × % tarjeta + base × % impuesto para precio sugerido
```

- El envío y el empaque **no** forman parte del costo del inventario.
- El envío sí cuenta en el total pagado; el empaque no, y no crea gastos.
- Con el impuesto de compra incluido (el caso habitual), la base es «costo neto × 2».
- Detalles, la tabla de qué entra en cada total y las reglas anteriores, en `docs/02-reglas-de-negocio.md`.

## Decisiones abiertas (preguntar a la propietaria)

- Tratamiento de «Otros cargos». Hoy solo cuenta en el cuadre y el campo está oculto en las compras nuevas.
- Qué fuente de existencias manda para el panel y para WhatAlo: el libro de Lunett Gestión o el archivo de Invoice Manager. También, si las ventas deben restarse del libro.
- Campos de la futura pantalla «Gastos operacionales».

## Mensaje de traspaso (para copiar a otra IA)

```
Continúas el proyecto «Lunett Gestión» (repositorio privado lunett-gestion, rama main), una aplicación
web privada en español para Lunett Studio: Node 22 + Fastify + SQLite (better-sqlite3) + React/Vite,
desplegada en Railway desde main con los datos en un volumen /data. Antes de hacer nada, lee
CONTINUIDAD.md y luego docs/02-reglas-de-negocio.md y docs/06-estado-y-pendientes.md.

Reglas que no se pueden romper: no modifiques registros existentes (compras, líneas, productos, costos,
precios, cantidades, inventario) ni hagas recálculos o migraciones de datos sin pedido expreso de la
propietaria; las migraciones solo agregan columnas o tablas; consultar no guarda; nada se asigna,
aprueba, confirma ni sincroniza solo; cada compra conserva su fórmula (compras.formula_precio); fechas
en día/mes/año; nunca escribas secretos en el código, los registros ni la documentación. Cada commit
en main se publica en Railway: ejecuta npm test (97 pruebas), npx tsc --noEmit y npm run build antes
de subir.

Fórmula vigente (versión 3): costo = neto + impuesto de compra no incluido; base = costo × 2;
sugerido = base + envío unitario + empaque unitario + base × % tarjeta + base × % impuesto para precio.
El envío y el empaque no son costo del inventario; el envío cuenta en el total pagado y el empaque no.

No tienes acceso a la base de producción ni al panel de Railway: no afirmes nada sobre producción sin
que la propietaria lo confirme. Decisiones abiertas: «Otros cargos», la fuente de existencias (libro
propio o Invoice Manager), descontar ventas y la pantalla de Gastos operacionales. Pregunta antes de
cambiar cualquier regla de negocio. Responde a la propietaria en español, tratándola de «usted».
```

## Historial de commits

| Commit | Fecha (UTC) | Cambio |
|---|---|---|
| `d0c9e43` | 11/12/2026 23:26 | Fórmula 3: impuesto de compra en el costo; % impuesto solo para el precio; «Otros cargos» oculto |
| `8776ff2` | 11/12/2026 23:04 | Fórmula 2: costo = neto; envío y empaque aparte |
| `35327b0` | 11/12/2026 22:33 | Inventario, inventario inicial, ajustes, exportación a Excel; protección de datos existentes |
| `9c3b10a` | 11/12/2026 22:13 | Empaque fuera del costo (con una herramienta de corrección retirada después, nunca ejecutada) |
| `f66d9bb` | 11/12/2026 22:04 | Valores de precio por factura |
| `fa13429` | 11/12/2026 21:04 | Foto reducida para la lectura, reglas «como el Excel», paso a buscar código |
| `0dc109a` | 11/12/2026 20:32 | Campo de fecha en el celular |
| `36a7fdb` | 11/12/2026 20:21 | Buscador de códigos Lunett |
| `3b58688` … `59f4ee5` | 11/12/2026 | Docker y Railway |
| `bdb2fbe` | 11/12/2026 15:02 | Pruebas con una compra inventada en lugar de una factura real |
| `37a8f86`, `d8f226d`, `b5c2d78` | 11/12/2026 | Importador del Excel real, fechas día/mes/año, PUR |
| `9e8b176`, `dc3d655` | 11/12/2026 | Versión inicial: servidor, interfaz y documentación |
