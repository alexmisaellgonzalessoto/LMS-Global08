BEGIN;

CREATE TABLE instituciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo varchar(64) NOT NULL UNIQUE CHECK (length(trim(codigo)) > 0),
  nombre varchar(200) NOT NULL CHECK (length(trim(nombre)) > 0),
  activa boolean NOT NULL DEFAULT true,
  creada_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE usuarios (
  institucion_id uuid NOT NULL REFERENCES instituciones(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  cognito_sub uuid NOT NULL UNIQUE,
  correo varchar(254) NOT NULL CHECK (length(trim(correo)) > 0),
  nombre varchar(200) NOT NULL CHECK (length(trim(nombre)) > 0),
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, id)
);

CREATE UNIQUE INDEX usuarios_correo_institucion ON usuarios (institucion_id, lower(correo));

CREATE TABLE usuarios_roles (
  institucion_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  rol varchar(32) NOT NULL CHECK (rol IN (
    'administradores', 'responsables_institucion', 'docentes', 'estudiantes'
  )),
  PRIMARY KEY (institucion_id, usuario_id, rol),
  FOREIGN KEY (institucion_id, usuario_id) REFERENCES usuarios(institucion_id, id) ON DELETE CASCADE
);

ALTER TABLE instituciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE instituciones FORCE ROW LEVEL SECURITY;
ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE usuarios FORCE ROW LEVEL SECURITY;
ALTER TABLE usuarios_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE usuarios_roles FORCE ROW LEVEL SECURITY;

CREATE POLICY instituciones_aislamiento ON instituciones
  USING (id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY usuarios_aislamiento ON usuarios
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

CREATE POLICY usuarios_roles_aislamiento ON usuarios_roles
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

COMMIT;
