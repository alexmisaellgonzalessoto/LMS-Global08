BEGIN;

CREATE TABLE sesiones_en_vivo (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  clase_id uuid NOT NULL,
  docente_id uuid NOT NULL,
  estado varchar(16) NOT NULL DEFAULT 'programada',
  creada_en timestamptz NOT NULL DEFAULT now(),
  iniciada_en timestamptz,
  finalizada_en timestamptz,
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, clase_id),
  FOREIGN KEY (institucion_id, clase_id) REFERENCES clases(institucion_id, id),
  FOREIGN KEY (institucion_id, docente_id) REFERENCES usuarios(institucion_id, id),
  CHECK (
    (estado = 'programada' AND iniciada_en IS NULL AND finalizada_en IS NULL)
    OR (estado = 'en_curso' AND iniciada_en IS NOT NULL AND finalizada_en IS NULL)
    OR (estado = 'finalizada' AND iniciada_en IS NOT NULL AND finalizada_en IS NOT NULL AND finalizada_en >= iniciada_en)
  ),
  CHECK (iniciada_en IS NULL OR iniciada_en >= creada_en)
);

ALTER TABLE sesiones_en_vivo ENABLE ROW LEVEL SECURITY;
ALTER TABLE sesiones_en_vivo FORCE ROW LEVEL SECURITY;

CREATE POLICY sesiones_en_vivo_aislamiento ON sesiones_en_vivo
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON sesiones_en_vivo TO lms_aplicacion;

COMMIT;
