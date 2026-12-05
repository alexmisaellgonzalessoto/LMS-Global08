BEGIN;

CREATE TABLE transmisiones_sesiones (
  institucion_id uuid NOT NULL,
  sesion_id uuid NOT NULL,
  flujo_arn varchar(1024) NOT NULL UNIQUE,
  asociada_en timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institucion_id, sesion_id),
  FOREIGN KEY (institucion_id, sesion_id) REFERENCES sesiones_en_vivo(institucion_id, id),
  CHECK (flujo_arn ~ '^arn:aws:kinesisvideo:us-east-2:[0-9]{12}:stream/[a-zA-Z0-9_.-][a-zA-Z0-9_.-]{0,255}/[0-9]+$')
);

ALTER TABLE transmisiones_sesiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE transmisiones_sesiones FORCE ROW LEVEL SECURITY;

CREATE POLICY transmisiones_sesiones_aislamiento ON transmisiones_sesiones
  USING (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid)
  WITH CHECK (institucion_id = nullif(current_setting('app.institucion_id', true), '')::uuid);

GRANT SELECT ON transmisiones_sesiones TO lms_aplicacion;

COMMIT;
