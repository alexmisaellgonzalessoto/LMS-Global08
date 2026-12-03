BEGIN;

ALTER TABLE preguntas_evaluacion ADD CONSTRAINT preguntas_evaluacion_identidad UNIQUE (institucion_id, evaluacion_id, id);
ALTER TABLE opciones_pregunta ADD CONSTRAINT opciones_pregunta_identidad UNIQUE (institucion_id, pregunta_id, id);

CREATE TABLE intentos_evaluacion (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  evaluacion_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  iniciado_en timestamptz NOT NULL DEFAULT now(),
  finalizado_en timestamptz,
  porcentaje numeric(5, 2) CHECK (porcentaje >= 0 AND porcentaje <= 100),
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, evaluacion_id, usuario_id),
  UNIQUE (institucion_id, id, evaluacion_id),
  FOREIGN KEY (institucion_id, evaluacion_id) REFERENCES evaluaciones(institucion_id, id),
  FOREIGN KEY (institucion_id, usuario_id) REFERENCES usuarios(institucion_id, id),
  CHECK (finalizado_en IS NULL OR finalizado_en >= iniciado_en),
  CHECK ((finalizado_en IS NULL AND porcentaje IS NULL) OR (finalizado_en IS NOT NULL AND porcentaje IS NOT NULL))
);

CREATE INDEX intentos_usuario ON intentos_evaluacion (institucion_id, usuario_id, evaluacion_id);

CREATE TABLE respuestas_evaluacion (
  institucion_id uuid NOT NULL,
  intento_id uuid NOT NULL,
  evaluacion_id uuid NOT NULL,
  pregunta_id uuid NOT NULL,
  opcion_id uuid NOT NULL,
  respondida_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, intento_id, pregunta_id),
  FOREIGN KEY (institucion_id, intento_id, evaluacion_id) REFERENCES intentos_evaluacion(institucion_id, id, evaluacion_id),
  FOREIGN KEY (institucion_id, evaluacion_id, pregunta_id) REFERENCES preguntas_evaluacion(institucion_id, evaluacion_id, id),
  FOREIGN KEY (institucion_id, pregunta_id, opcion_id) REFERENCES opciones_pregunta(institucion_id, pregunta_id, id)
);

ALTER TABLE intentos_evaluacion ENABLE ROW LEVEL SECURITY;
ALTER TABLE intentos_evaluacion FORCE ROW LEVEL SECURITY;
ALTER TABLE respuestas_evaluacion ENABLE ROW LEVEL SECURITY;
ALTER TABLE respuestas_evaluacion FORCE ROW LEVEL SECURITY;

CREATE POLICY intentos_evaluacion_aislamiento ON intentos_evaluacion
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY respuestas_evaluacion_aislamiento ON respuestas_evaluacion
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON intentos_evaluacion, respuestas_evaluacion TO lms_aplicacion;

COMMIT;
