const { CognitoJwtVerifier } = require("aws-jwt-verify");

function crearVerificador(configuracion = process.env) {
  const userPoolId = configuracion.COGNITO_USER_POOL_ID;
  const clientId = configuracion.COGNITO_CLIENT_ID;

  if (!userPoolId || !clientId) {
    return null;
  }

  return CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: "access" });
}

module.exports = { crearVerificador };
