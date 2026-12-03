BEGIN;

CREATE TABLE archivos_curso (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  curso_id uuid NOT NULL,
  autor_id uuid NOT NULL,
  nombre_original varchar(255) NOT NULL CHECK (length(trim(nombre_original)) > 0),
  tipo_contenido varchar(255) NOT NULL CHECK (length(trim(tipo_contenido)) > 0),
  tamano_bytes bigint NOT NULL CHECK (tamano_bytes > 0),
  clave_objeto text GENERATED ALWAYS AS (
    'instituciones/' || institucion_id::text || '/cursos/' || curso_id::text || '/archivos/' || id::text
  ) STORED,
  estado varchar(20) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'disponible')),
  creado_en timestamptz NOT NULL DEFAULT now(),
  disponible_en timestamptz,
  PRIMARY KEY (institucion_id, id),
  UNIQUE (clave_objeto),
  FOREIGN KEY (institucion_id, curso_id) REFERENCES cursos(institucion_id, id),
  FOREIGN KEY (institucion_id, autor_id) REFERENCES usuarios(institucion_id, id),
  CHECK ((estado = 'pendiente' AND disponible_en IS NULL) OR
    (estado = 'disponible' AND disponible_en IS NOT NULL AND disponible_en >= creado_en))
);

CREATE INDEX archivos_curso_fecha ON archivos_curso (institucion_id, curso_id, creado_en, id);

ALTER TABLE archivos_curso ENABLE ROW LEVEL SECURITY;
ALTER TABLE archivos_curso FORCE ROW LEVEL SECURITY;

CREATE POLICY archivos_curso_aislamiento ON archivos_curso
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON archivos_curso TO lms_aplicacion;

COMMIT;
