BEGIN;

CREATE TABLE tareas (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  curso_id uuid NOT NULL,
  autor_id uuid NOT NULL,
  titulo varchar(200) NOT NULL CHECK (length(trim(titulo)) > 0),
  descripcion varchar(10000) NOT NULL DEFAULT '',
  fecha_limite timestamptz NOT NULL,
  publicada boolean NOT NULL DEFAULT false,
  creada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, id),
  FOREIGN KEY (institucion_id, curso_id) REFERENCES cursos(institucion_id, id),
  FOREIGN KEY (institucion_id, autor_id) REFERENCES usuarios(institucion_id, id)
);

CREATE INDEX tareas_curso_limite ON tareas (institucion_id, curso_id, fecha_limite, id);

CREATE TABLE entregas (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tarea_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  contenido varchar(20000) NOT NULL CHECK (length(trim(contenido)) > 0),
  entregada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, tarea_id, usuario_id),
  FOREIGN KEY (institucion_id, tarea_id) REFERENCES tareas(institucion_id, id),
  FOREIGN KEY (institucion_id, usuario_id) REFERENCES usuarios(institucion_id, id)
);

CREATE INDEX entregas_usuario ON entregas (institucion_id, usuario_id, tarea_id);

ALTER TABLE tareas ENABLE ROW LEVEL SECURITY;
ALTER TABLE tareas FORCE ROW LEVEL SECURITY;
ALTER TABLE entregas ENABLE ROW LEVEL SECURITY;
ALTER TABLE entregas FORCE ROW LEVEL SECURITY;

CREATE POLICY tareas_aislamiento ON tareas
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY entregas_aislamiento ON entregas
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON tareas, entregas TO lms_aplicacion;

COMMIT;
