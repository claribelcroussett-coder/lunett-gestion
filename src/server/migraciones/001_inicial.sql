-- Lunett Gestión: esquema inicial.
-- Convenciones:
--   *_cent  = importe en centavos de DOP (entero). Nunca se usan flotantes para dinero.
--   *_pct, tasas = texto decimal exacto ("18", "0.15", "58.75").
--   Fechas = texto ISO 8601 (AAAA-MM-DD o fecha-hora completa en UTC).

CREATE TABLE usuarios (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'propietaria' CHECK (rol IN ('propietaria')),
  activo INTEGER NOT NULL DEFAULT 1,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sesiones (
  token_hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira_en TEXT NOT NULL,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE configuracion (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL,
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE proveedores (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
  moneda_defecto TEXT NOT NULL DEFAULT 'DOP',
  notas TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Reglas configurables por proveedor. NULL = no definido (no se asume nada).
CREATE TABLE reglas_proveedor (
  proveedor_id INTEGER PRIMARY KEY REFERENCES proveedores(id) ON DELETE CASCADE,
  descuento_pct TEXT,
  tasa_cambio_dop TEXT,
  metodo_envio TEXT CHECK (metodo_envio IN ('cantidad','valor','manual')),
  empaque_unitario_cent INTEGER,
  otros_unitarios_cent INTEGER,
  impuesto_tratamiento TEXT CHECK (impuesto_tratamiento IN ('incluido','no_aplica','agregar','pendiente')),
  impuesto_pct TEXT,
  comision_tarjeta_pct TEXT,
  multiplicador TEXT,
  redondeo TEXT NOT NULL DEFAULT 'ninguno',
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Archivos privados (facturas, fotos, plantillas, Excel). Nunca se sirven sin firma + sesión.
CREATE TABLE documentos (
  id TEXT PRIMARY KEY,
  nombre_original TEXT NOT NULL,
  mime TEXT NOT NULL,
  tamano INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  ruta_relativa TEXT NOT NULL,
  categoria TEXT NOT NULL CHECK (categoria IN ('factura','foto','excel','plantilla','exportacion','otro')),
  subido_por INTEGER REFERENCES usuarios(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_documentos_sha ON documentos(sha256);

CREATE TABLE compras (
  id_compra INTEGER PRIMARY KEY,
  proveedor TEXT,
  proveedor_id INTEGER REFERENCES proveedores(id),
  numero_factura TEXT,
  fecha_compra TEXT,
  secuencia_compra INTEGER,
  moneda TEXT NOT NULL DEFAULT 'DOP',
  tasa_cambio_dop TEXT,
  subtotal_mercancia_cent INTEGER,
  descuento_general_cent INTEGER NOT NULL DEFAULT 0,
  envio_total_cent INTEGER NOT NULL DEFAULT 0,
  otros_cargos_cent INTEGER NOT NULL DEFAULT 0,
  impuestos_factura_cent INTEGER,
  total_pagado_cent INTEGER,
  metodo_prorrateo TEXT NOT NULL DEFAULT 'cantidad' CHECK (metodo_prorrateo IN ('cantidad','valor','manual')),
  impuesto_tratamiento TEXT NOT NULL DEFAULT 'pendiente' CHECK (impuesto_tratamiento IN ('incluido','no_aplica','agregar','pendiente')),
  impuesto_pct TEXT,
  documento_original TEXT REFERENCES documentos(id),
  huella_archivo TEXT,
  estado_compra TEXT NOT NULL DEFAULT 'borrador'
    CHECK (estado_compra IN ('borrador','en_revision','confirmada','referencia_historica','anulada')),
  origen TEXT NOT NULL DEFAULT 'manual' CHECK (origen IN ('factura','manual','excel')),
  origen_ref TEXT UNIQUE,
  extraccion_estado TEXT NOT NULL DEFAULT 'no_solicitada'
    CHECK (extraccion_estado IN ('no_solicitada','pendiente_configuracion','completada','fallida','manual')),
  extraccion_json TEXT,
  extraccion_alertas TEXT,
  referencia_invoice_manager TEXT,
  calculo_json TEXT,
  notas TEXT,
  confirmada_en TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_compras_factura ON compras(proveedor, numero_factura);
CREATE INDEX idx_compras_huella ON compras(huella_archivo);

CREATE TABLE lineas_compra (
  id_linea_compra INTEGER PRIMARY KEY,
  id_compra INTEGER NOT NULL REFERENCES compras(id_compra) ON DELETE CASCADE,
  orden INTEGER NOT NULL DEFAULT 0,
  codigo_producto TEXT,
  codigo_proveedor TEXT,
  descripcion_original TEXT,
  unidad_compra TEXT NOT NULL DEFAULT 'unidad',
  cantidad_comprada INTEGER,
  costo_unitario_origen TEXT,
  importe_linea_origen TEXT,
  descuento_pct TEXT,
  envio_manual_cent INTEGER,
  -- Resultados del cálculo (DOP, centavos)
  costo_unitario_neto_cent INTEGER,
  envio_linea_cent INTEGER,
  envio_unitario_cent INTEGER,
  empaque_unitario_cent INTEGER,
  otros_costos_unitarios_cent INTEGER,
  impuesto_unitario_cent INTEGER,
  costo_unitario_total_cent INTEGER,
  ajuste_redondeo_cent INTEGER,
  precio_sugerido_cent INTEGER,
  precio_venta_final_cent INTEGER,
  precio_estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (precio_estado IN ('pendiente','aprobado')),
  precio_aprobado_en TEXT,
  campos_inciertos TEXT,
  calculo_traza TEXT,
  origen_ref TEXT UNIQUE,
  origen_hoja TEXT,
  origen_fila INTEGER,
  origen_archivo TEXT
);
CREATE INDEX idx_lineas_codigo ON lineas_compra(codigo_producto);

CREATE TABLE productos (
  codigo TEXT PRIMARY KEY,
  nombre TEXT,
  categoria TEXT,
  material TEXT,
  descripcion_web TEXT,
  unidad_venta TEXT NOT NULL DEFAULT 'unidad',
  tipo TEXT NOT NULL DEFAULT 'venta' CHECK (tipo IN ('venta','empaque','uso_interno')),
  estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','aprobado','archivado')),
  publicar_web INTEGER NOT NULL DEFAULT 0,
  notas TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE componentes (
  producto_codigo TEXT NOT NULL REFERENCES productos(codigo) ON DELETE CASCADE,
  componente_codigo TEXT NOT NULL REFERENCES productos(codigo),
  cantidad TEXT NOT NULL,
  PRIMARY KEY (producto_codigo, componente_codigo),
  CHECK (producto_codigo <> componente_codigo)
);

CREATE TABLE fotos (
  id INTEGER PRIMARY KEY,
  producto_codigo TEXT NOT NULL REFERENCES productos(codigo) ON DELETE CASCADE,
  documento_id TEXT NOT NULL REFERENCES documentos(id),
  tipo TEXT NOT NULL DEFAULT 'original' CHECK (tipo IN ('original','web','redes')),
  orden INTEGER NOT NULL DEFAULT 0,
  principal INTEGER NOT NULL DEFAULT 0,
  aprobada INTEGER NOT NULL DEFAULT 0,
  token_publico TEXT UNIQUE,
  origen TEXT NOT NULL DEFAULT 'subida' CHECK (origen IN ('subida','google_drive')),
  origen_ref TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (producto_codigo, origen, origen_ref)
);

-- Relación estable código Lunett <-> identificador externo.
CREATE TABLE identificadores_externos (
  id INTEGER PRIMARY KEY,
  producto_codigo TEXT NOT NULL REFERENCES productos(codigo) ON DELETE CASCADE,
  sistema TEXT NOT NULL CHECK (sistema IN ('whatalo','invoice_manager')),
  id_externo TEXT NOT NULL,
  url TEXT,
  ultimo_estado_remoto TEXT,
  ultimo_envio_hash TEXT,
  sincronizado_en TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (sistema, id_externo),
  UNIQUE (producto_codigo, sistema)
);

-- Copia local de lectura del catálogo remoto de WhatAlo.
CREATE TABLE whatalo_productos (
  id TEXT PRIMARY KEY,
  nombre TEXT,
  slug TEXT,
  sku TEXT,
  precio TEXT,
  activo INTEGER,
  stock INTEGER,
  imagen TEXT,
  actualizado_remoto TEXT,
  datos_json TEXT NOT NULL,
  leido_en TEXT NOT NULL
);
CREATE TABLE whatalo_categorias (
  id TEXT PRIMARY KEY,
  nombre TEXT,
  slug TEXT,
  datos_json TEXT NOT NULL,
  leido_en TEXT NOT NULL
);

CREATE TABLE importaciones (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('excel_inventario','im_existencias','im_ventas','im_productos')),
  archivo_nombre TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  documento_id TEXT REFERENCES documentos(id),
  origen TEXT NOT NULL DEFAULT 'subida' CHECK (origen IN ('subida','onedrive')),
  origen_ref TEXT,
  origen_version TEXT,
  estado TEXT NOT NULL DEFAULT 'vista_previa' CHECK (estado IN ('vista_previa','aplicada','descartada')),
  mapeo_json TEXT,
  analisis_json TEXT,
  resumen_json TEXT,
  fecha_corte TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  aplicada_en TEXT
);

CREATE TABLE filas_importadas (
  id INTEGER PRIMARY KEY,
  importacion_id INTEGER NOT NULL REFERENCES importaciones(id) ON DELETE CASCADE,
  archivo TEXT NOT NULL,
  hoja TEXT NOT NULL,
  fila INTEGER NOT NULL,
  clasificacion TEXT NOT NULL CHECK (clasificacion IN ('compra','producto','venta','gasto','componente','excluida','existencia')),
  motivo TEXT,
  datos_json TEXT NOT NULL,
  celdas_json TEXT,
  conflictos_json TEXT,
  entidad_ref TEXT
);
CREATE INDEX idx_filas_importacion ON filas_importadas(importacion_id);

-- Existencias: instantáneas importadas desde Invoice Manager (fuente oficial de stock).
CREATE TABLE existencias (
  importacion_id INTEGER NOT NULL REFERENCES importaciones(id) ON DELETE CASCADE,
  producto_codigo TEXT NOT NULL,
  nombre_im TEXT,
  cantidad TEXT NOT NULL,
  PRIMARY KEY (importacion_id, producto_codigo)
);

CREATE TABLE ventas (
  id INTEGER PRIMARY KEY,
  sistema_origen TEXT NOT NULL DEFAULT 'invoice_manager',
  documento_venta TEXT NOT NULL,
  linea_ref TEXT NOT NULL,
  fecha TEXT,
  cliente TEXT,
  producto_codigo TEXT,
  descripcion TEXT,
  cantidad TEXT,
  total_cent INTEGER,
  importacion_id INTEGER REFERENCES importaciones(id),
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (sistema_origen, documento_venta, linea_ref)
);

-- Gastos detectados en el Excel (no forman parte del costo unitario automáticamente).
CREATE TABLE gastos (
  id INTEGER PRIMARY KEY,
  fecha TEXT,
  concepto TEXT,
  importe_cent INTEGER,
  origen_ref TEXT UNIQUE,
  importacion_id INTEGER REFERENCES importaciones(id)
);

-- Registro de operaciones de sincronización.
CREATE TABLE operaciones_sync (
  id TEXT PRIMARY KEY,
  clave_idempotencia TEXT NOT NULL UNIQUE,
  sistema TEXT NOT NULL CHECK (sistema IN ('whatalo','invoice_manager','excel','onedrive','google_drive')),
  tipo TEXT NOT NULL,
  entidad TEXT,
  entidad_id TEXT,
  payload_json TEXT,
  vista_previa_json TEXT,
  estado TEXT NOT NULL DEFAULT 'requiere_aprobacion'
    CHECK (estado IN ('requiere_aprobacion','pendiente','en_curso','exitosa','fallida','incierta','conflicto','pendiente_manual','cancelada')),
  intentos INTEGER NOT NULL DEFAULT 0,
  resultado_json TEXT,
  error TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  aprobada_en TEXT,
  finalizada_en TEXT
);
CREATE INDEX idx_ops_estado ON operaciones_sync(estado);

-- Credenciales OAuth cifradas y estado de cada conexión.
CREATE TABLE conexiones (
  sistema TEXT PRIMARY KEY,
  tokens_cifrados TEXT,
  cuenta_json TEXT,
  error TEXT,
  ultima_prueba TEXT,
  ultima_sincronizacion TEXT,
  estado_cursor TEXT,
  actualizado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE oauth_estados (
  estado TEXT PRIMARY KEY,
  sistema TEXT NOT NULL,
  verificador TEXT NOT NULL,
  expira_en TEXT NOT NULL
);

CREATE TABLE auditoria (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER,
  accion TEXT NOT NULL,
  entidad TEXT,
  entidad_id TEXT,
  detalle_json TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
