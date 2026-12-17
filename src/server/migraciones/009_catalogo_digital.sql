-- Catálogo Digital Lunett. Solo agrega columnas y tablas: los productos, fotos, precios e inventario
-- existentes no cambian (las columnas nuevas empiezan sin publicar / no visibles).
-- El producto sigue siendo uno por código Lunett: no hay una segunda tabla de productos.

ALTER TABLE productos ADD COLUMN catalogo_publicado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN catalogo_publicado_en TEXT;
ALTER TABLE productos ADD COLUMN catalogo_destacado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN catalogo_novedad INTEGER NOT NULL DEFAULT 0;
ALTER TABLE productos ADD COLUMN temporada TEXT;

-- Fotos: cuáles se muestran en el catálogo público y su enlace público propio (independiente del de WhatAlo).
ALTER TABLE fotos ADD COLUMN visible_catalogo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fotos ADD COLUMN token_catalogo TEXT;
CREATE UNIQUE INDEX idx_fotos_token_catalogo ON fotos(token_catalogo) WHERE token_catalogo IS NOT NULL;

CREATE TABLE colecciones (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
  slug TEXT NOT NULL UNIQUE,
  descripcion TEXT,
  activa INTEGER NOT NULL DEFAULT 1,
  orden INTEGER NOT NULL DEFAULT 0,
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE producto_colecciones (
  producto_codigo TEXT NOT NULL REFERENCES productos(codigo) ON DELETE CASCADE,
  coleccion_id INTEGER NOT NULL REFERENCES colecciones(id) ON DELETE CASCADE,
  PRIMARY KEY (producto_codigo, coleccion_id)
);
