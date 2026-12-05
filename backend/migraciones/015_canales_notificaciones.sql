BEGIN;

CREATE TABLE canales_notificaciones (
  institucion_id uuid NOT NULL,
  usuario_id uuid NOT NULL,
  tema_arn varchar(1024) NOT NULL UNIQUE,
  habilitado boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, usuario_id),
  FOREIGN KEY (institucion_id, usuario_id) REFERENCES usuarios(institucion_id, id),
  CHECK (tema_arn ~ '^arn:aws:sns:us-east-2:[0-9]{12}:[a-zA-Z0-9_-][a-zA-Z0-9_-]{0,255}$')
);

ALTER TABLE canales_notificaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE canales_notificaciones FORCE ROW LEVEL SECURITY;

CREATE POLICY canales_notificaciones_aislamiento ON canales_notificaciones
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT ON canales_notificaciones TO lms_aplicacion;

COMMIT;
