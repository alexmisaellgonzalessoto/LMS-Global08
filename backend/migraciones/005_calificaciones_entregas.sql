BEGIN;

CREATE TABLE calificaciones_entregas (
  institucion_id uuid NOT NULL,
  entrega_id uuid NOT NULL,
  calificador_id uuid NOT NULL,
  porcentaje numeric(5, 2) NOT NULL CHECK (porcentaje >= 0 AND porcentaje <= 100),
  retroalimentacion varchar(4000) NOT NULL DEFAULT '',
  calificada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, entrega_id),
  FOREIGN KEY (institucion_id, entrega_id) REFERENCES entregas(institucion_id, id),
  FOREIGN KEY (institucion_id, calificador_id) REFERENCES usuarios(institucion_id, id)
);

CREATE INDEX calificaciones_docente ON calificaciones_entregas (institucion_id, calificador_id, entrega_id);

ALTER TABLE calificaciones_entregas ENABLE ROW LEVEL SECURITY;
ALTER TABLE calificaciones_entregas FORCE ROW LEVEL SECURITY;

CREATE POLICY calificaciones_entregas_aislamiento ON calificaciones_entregas
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON calificaciones_entregas TO lms_aplicacion;

COMMIT;
