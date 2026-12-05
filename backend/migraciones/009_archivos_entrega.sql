BEGIN;

ALTER TABLE entregas ADD CONSTRAINT entregas_autor_identidad UNIQUE (institucion_id, id, usuario_id);

CREATE TABLE archivos_entrega (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  entrega_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  nombre_original varchar(255) NOT NULL CHECK (length(trim(nombre_original)) > 0),
  tipo_contenido varchar(255) NOT NULL CHECK (length(trim(tipo_contenido)) > 0),
  tamano_bytes bigint NOT NULL CHECK (tamano_bytes > 0),
  clave_objeto text GENERATED ALWAYS AS (
    'instituciones/' || institucion_id::text || '/entregas/' || entrega_id::text || '/archivos/' || id::text
  ) STORED,
  estado varchar(20) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'disponible')),
  creado_en timestamptz NOT NULL DEFAULT now(),
  disponible_en timestamptz,
  PRIMARY KEY (institucion_id, id),
  UNIQUE (clave_objeto),
  FOREIGN KEY (institucion_id, entrega_id, usuario_id) REFERENCES entregas(institucion_id, id, usuario_id),
  CHECK ((estado = 'pendiente' AND disponible_en IS NULL) OR
    (estado = 'disponible' AND disponible_en IS NOT NULL AND disponible_en >= creado_en))
);

CREATE INDEX archivos_entrega_fecha ON archivos_entrega (institucion_id, entrega_id, creado_en, id);

ALTER TABLE archivos_entrega ENABLE ROW LEVEL SECURITY;
ALTER TABLE archivos_entrega FORCE ROW LEVEL SECURITY;

CREATE POLICY archivos_entrega_aislamiento ON archivos_entrega
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON archivos_entrega TO lms_aplicacion;

COMMIT;
