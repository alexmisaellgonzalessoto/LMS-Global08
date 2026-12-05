BEGIN;

CREATE TABLE eventos_tareas_publicadas (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tarea_id uuid NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now(),
  enviado_en timestamptz,
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, tarea_id),
  FOREIGN KEY (institucion_id, tarea_id) REFERENCES tareas(institucion_id, id),
  CHECK (enviado_en IS NULL OR enviado_en >= creado_en)
);

CREATE INDEX eventos_tareas_sin_enviar ON eventos_tareas_publicadas (institucion_id, creado_en, id) WHERE enviado_en IS NULL;

ALTER TABLE eventos_tareas_publicadas ENABLE ROW LEVEL SECURITY;
ALTER TABLE eventos_tareas_publicadas FORCE ROW LEVEL SECURITY;

CREATE POLICY eventos_tareas_publicadas_aislamiento ON eventos_tareas_publicadas
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT ON eventos_tareas_publicadas TO lms_aplicacion;
GRANT UPDATE (enviado_en) ON eventos_tareas_publicadas TO lms_aplicacion;

COMMIT;
