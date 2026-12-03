BEGIN;

CREATE TABLE cursos (
  institucion_id uuid NOT NULL REFERENCES instituciones(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  codigo varchar(64) NOT NULL CHECK (length(trim(codigo)) > 0),
  nombre varchar(200) NOT NULL CHECK (length(trim(nombre)) > 0),
  descripcion varchar(4000) NOT NULL DEFAULT '',
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, id),
  UNIQUE (institucion_id, codigo)
);

CREATE TABLE cursos_participantes (
  institucion_id uuid NOT NULL,
  curso_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  rol varchar(16) NOT NULL CHECK (rol IN ('docentes', 'estudiantes')),
  inscrito_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, curso_id, usuario_id),
  FOREIGN KEY (institucion_id, curso_id) REFERENCES cursos(institucion_id, id),
  FOREIGN KEY (institucion_id, usuario_id) REFERENCES usuarios(institucion_id, id)
);

CREATE INDEX cursos_participantes_usuario ON cursos_participantes (institucion_id, usuario_id, curso_id);

CREATE TABLE clases (
  institucion_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  curso_id uuid NOT NULL,
  titulo varchar(200) NOT NULL CHECK (length(trim(titulo)) > 0),
  descripcion varchar(4000) NOT NULL DEFAULT '',
  inicio timestamptz NOT NULL,
  fin timestamptz NOT NULL,
  creada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, id),
  FOREIGN KEY (institucion_id, curso_id) REFERENCES cursos(institucion_id, id),
  CHECK (fin > inicio)
);

CREATE INDEX clases_curso_inicio ON clases (institucion_id, curso_id, inicio, id);

ALTER TABLE cursos ENABLE ROW LEVEL SECURITY;
ALTER TABLE cursos FORCE ROW LEVEL SECURITY;
ALTER TABLE cursos_participantes ENABLE ROW LEVEL SECURITY;
ALTER TABLE cursos_participantes FORCE ROW LEVEL SECURITY;
ALTER TABLE clases ENABLE ROW LEVEL SECURITY;
ALTER TABLE clases FORCE ROW LEVEL SECURITY;

CREATE POLICY cursos_aislamiento ON cursos
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY cursos_participantes_aislamiento ON cursos_participantes
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY clases_aislamiento ON clases
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON cursos, cursos_participantes, clases TO lms_aplicacion;

COMMIT;
