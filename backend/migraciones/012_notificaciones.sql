BEGIN;

CREATE TABLE notificaciones (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  destinatario_id uuid NOT NULL,
  evento_id uuid NOT NULL,
  titulo varchar(200) NOT NULL CHECK (length(trim(titulo)) > 0),
  mensaje varchar(4000) NOT NULL CHECK (length(trim(mensaje)) > 0),
  creada_en timestamptz NOT NULL DEFAULT now(),
  leida_en timestamptz,
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, destinatario_id, evento_id),
  FOREIGN KEY (institucion_id, destinatario_id) REFERENCES usuarios(institucion_id, id),
  CHECK (leida_en IS NULL OR leida_en >= creada_en)
);

CREATE INDEX notificaciones_destinatario_fecha ON notificaciones (institucion_id, destinatario_id, creada_en, id);

ALTER TABLE notificaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE notificaciones FORCE ROW LEVEL SECURITY;

CREATE POLICY notificaciones_aislamiento ON notificaciones
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT ON notificaciones TO lms_aplicacion;
GRANT UPDATE (leida_en) ON notificaciones TO lms_aplicacion;

COMMIT;
