BEGIN;

CREATE TABLE recordatorios_clases (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  clase_id uuid NOT NULL,
  inicio timestamptz NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, clase_id, inicio),
  FOREIGN KEY (institucion_id, clase_id) REFERENCES clases(institucion_id, id)
);

ALTER TABLE recordatorios_clases ENABLE ROW LEVEL SECURITY;
ALTER TABLE recordatorios_clases FORCE ROW LEVEL SECURITY;

CREATE POLICY recordatorios_clases_aislamiento ON recordatorios_clases
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT ON recordatorios_clases TO lms_aplicacion;

COMMIT;
