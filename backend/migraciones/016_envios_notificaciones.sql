BEGIN;

CREATE TABLE envios_notificaciones (
  institucion_id uuid NOT NULL,
  notificacion_id uuid NOT NULL,
  tema_arn varchar(1024) NOT NULL,
  mensaje_id varchar(100) NOT NULL CHECK (length(trim(mensaje_id)) > 0),
  enviado_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, notificacion_id),
  FOREIGN KEY (institucion_id, notificacion_id) REFERENCES notificaciones(institucion_id, id),
  CHECK (tema_arn ~ '^arn:aws:sns:us-east-2:[0-9]{12}:[a-zA-Z0-9_-][a-zA-Z0-9_-]{0,255}$')
);

ALTER TABLE envios_notificaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE envios_notificaciones FORCE ROW LEVEL SECURITY;

CREATE POLICY envios_notificaciones_aislamiento ON envios_notificaciones
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT, INSERT ON envios_notificaciones TO lms_aplicacion;

COMMIT;
