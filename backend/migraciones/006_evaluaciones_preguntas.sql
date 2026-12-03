BEGIN;

CREATE TABLE evaluaciones (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  curso_id uuid NOT NULL,
  autor_id uuid NOT NULL,
  titulo varchar(200) NOT NULL CHECK (length(trim(titulo)) > 0),
  descripcion varchar(4000) NOT NULL DEFAULT '',
  abre_en timestamptz NOT NULL,
  cierra_en timestamptz NOT NULL,
  publicada boolean NOT NULL DEFAULT false,
  creada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, id),
  FOREIGN KEY (institucion_id, curso_id) REFERENCES cursos(institucion_id, id),
  FOREIGN KEY (institucion_id, autor_id) REFERENCES usuarios(institucion_id, id),
  CHECK (cierra_en > abre_en)
);

CREATE INDEX evaluaciones_curso_apertura ON evaluaciones (institucion_id, curso_id, abre_en, id);

CREATE TABLE preguntas_evaluacion (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  evaluacion_id uuid NOT NULL,
  enunciado varchar(4000) NOT NULL CHECK (length(trim(enunciado)) > 0),
  orden integer NOT NULL CHECK (orden > 0),
  puntaje numeric(7, 2) NOT NULL CHECK (puntaje > 0 AND puntaje < 'Infinity'::numeric),
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, evaluacion_id, orden),
  FOREIGN KEY (institucion_id, evaluacion_id) REFERENCES evaluaciones(institucion_id, id)
);

CREATE TABLE opciones_pregunta (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  pregunta_id uuid NOT NULL,
  texto varchar(2000) NOT NULL CHECK (length(trim(texto)) > 0),
  orden integer NOT NULL CHECK (orden > 0),
  correcta boolean NOT NULL DEFAULT false,
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, pregunta_id, orden),
  FOREIGN KEY (institucion_id, pregunta_id) REFERENCES preguntas_evaluacion(institucion_id, id)
);

CREATE UNIQUE INDEX opciones_respuesta_correcta ON opciones_pregunta (institucion_id, pregunta_id) WHERE correcta;

ALTER TABLE evaluaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE evaluaciones FORCE ROW LEVEL SECURITY;
ALTER TABLE preguntas_evaluacion ENABLE ROW LEVEL SECURITY;
ALTER TABLE preguntas_evaluacion FORCE ROW LEVEL SECURITY;
ALTER TABLE opciones_pregunta ENABLE ROW LEVEL SECURITY;
ALTER TABLE opciones_pregunta FORCE ROW LEVEL SECURITY;

CREATE POLICY evaluaciones_aislamiento ON evaluaciones
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY preguntas_evaluacion_aislamiento ON preguntas_evaluacion
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY opciones_pregunta_aislamiento ON opciones_pregunta
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON evaluaciones, preguntas_evaluacion, opciones_pregunta TO lms_aplicacion;

COMMIT;
