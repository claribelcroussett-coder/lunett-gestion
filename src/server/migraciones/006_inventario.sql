-- Solo crea tablas y columnas nuevas. No modifica ningún valor existente.

-- Compras creadas desde este cambio llevan 1 (empaque fuera del costo). Las existentes quedan vacías
-- y conservan su criterio anterior.
ALTER TABLE compras ADD COLUMN empaque_separado INTEGER;

-- Corte de inventario inicial (conteo manual o archivo exportado de Invoice Manager).
CREATE TABLE inventario_cortes (
  id INTEGER PRIMARY KEY,
  origen TEXT NOT NULL CHECK (origen IN ('manual','invoice_manager')),
  fecha_corte TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','aplicado','descartado')),
  documento_id TEXT REFERENCES documentos(id),
  huella_archivo TEXT,
  archivo_nombre TEXT,
  notas TEXT,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  aplicado_en TEXT,
  usuario_id INTEGER
);
-- El mismo documento de Invoice Manager no se puede aplicar dos veces.
CREATE UNIQUE INDEX idx_corte_huella_aplicada ON inventario_cortes(huella_archivo) WHERE estado = 'aplicado' AND huella_archivo IS NOT NULL;

CREATE TABLE inventario_corte_lineas (
  id INTEGER PRIMARY KEY,
  corte_id INTEGER NOT NULL REFERENCES inventario_cortes(id) ON DELETE CASCADE,
  orden INTEGER NOT NULL,
  fila_origen INTEGER,
  codigo TEXT,
  descripcion TEXT,
  cantidad TEXT,
  incluir INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_corte_lineas ON inventario_corte_lineas(corte_id);

-- Compras que el corte ya incluye (conciliación): sus entradas no se vuelven a sumar.
CREATE TABLE inventario_corte_compras (
  corte_id INTEGER NOT NULL REFERENCES inventario_cortes(id) ON DELETE CASCADE,
  id_compra INTEGER NOT NULL REFERENCES compras(id_compra),
  PRIMARY KEY (corte_id, id_compra)
);

-- Movimientos de inventario. La clave única impide duplicar un movimiento al repetir una operación.
CREATE TABLE movimientos_inventario (
  id INTEGER PRIMARY KEY,
  clave TEXT NOT NULL UNIQUE,
  producto_codigo TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('inicial','entrada_compra','anulacion_compra','ajuste')),
  cantidad INTEGER NOT NULL,
  fecha TEXT NOT NULL,
  corte_id INTEGER REFERENCES inventario_cortes(id),
  id_compra INTEGER REFERENCES compras(id_compra),
  id_linea_compra INTEGER REFERENCES lineas_compra(id_linea_compra),
  nota TEXT,
  usuario_id INTEGER,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_mov_codigo ON movimientos_inventario(producto_codigo, fecha);
CREATE INDEX idx_mov_compra ON movimientos_inventario(id_compra);
