const { SecretsManagerClient, GetSecretValueCommand } = require("@aws-sdk/client-secrets-manager");

function crearLectorCredenciales({ secretoArn = process.env.DB_SECRET_ARN, cuentaId = process.env.AWS_ACCOUNT_ID, cliente } = {}) {
  let secretos = cliente;
  return {
    async leer() {
      if (typeof cuentaId !== "string" || !/^[0-9]{12}$/.test(cuentaId) || typeof secretoArn !== "string" || secretoArn.length > 2048 ||
          !new RegExp(`^arn:aws:secretsmanager:us-east-2:${cuentaId}:secret:[a-zA-Z0-9/_+=.@-]+-[a-zA-Z0-9]{6}$`).test(secretoArn) || /[\r\n]/.test(secretoArn)) {
        throw new Error("El secreto de conexion de la aplicacion no esta configurado.");
      }
      secretos ||= new SecretsManagerClient({ region: "us-east-2", maxAttempts: 2 });
      let resultado;
      try {
        resultado = await secretos.send(new GetSecretValueCommand({ SecretId: secretoArn, VersionStage: "AWSCURRENT" }), { abortSignal: AbortSignal.timeout(5000) });
      } catch {
        throw new Error("No se pudieron recuperar las credenciales de la aplicacion.");
      }
      if (resultado.ARN !== secretoArn || typeof resultado.SecretString !== "string" || Buffer.byteLength(resultado.SecretString, "utf8") > 65536) {
        throw new Error("El secreto de conexion no contiene credenciales validas.");
      }
      let credenciales;
      try {
        credenciales = JSON.parse(resultado.SecretString);
      } catch {
        throw new Error("El secreto de conexion no contiene credenciales validas.");
      }
      if (!credenciales || typeof credenciales !== "object" || Array.isArray(credenciales) ||
          typeof credenciales.username !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(credenciales.username) ||
          ["administrador", "postgres", "admin", "rdsadmin", "rds_superuser", "lms_aplicacion"].includes(credenciales.username) ||
          typeof credenciales.password !== "string" || !credenciales.password.trim() || credenciales.password.length > 4096) {
        throw new Error("El secreto debe contener credenciales de un usuario de aplicacion.");
      }
      return { DB_USER: credenciales.username, DB_PASSWORD: credenciales.password };
    },
    cerrar() {
      secretos?.destroy();
    }
  };
}

module.exports = { crearLectorCredenciales };
