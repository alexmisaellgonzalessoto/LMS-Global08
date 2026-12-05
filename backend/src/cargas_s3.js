const { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

function crearCargasS3({ bucket = process.env.S3_MATERIALES_BUCKET, cliente } = {}) {
  let s3 = cliente;
  function prepararCliente(archivo) {
    if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || bucket === "lms-terraform-state-grupo8") {
      throw new Error("El almacenamiento de materiales no esta configurado.");
    }
    const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    if (!archivo || !new RegExp(`^instituciones/${uuid}/(?:cursos/${uuid}|entregas/${uuid})/archivos/${uuid}$`).test(archivo.clave_objeto) ||
        typeof archivo.tipo_contenido !== "string" || !archivo.tipo_contenido ||
        !/^[1-9][0-9]*$/.test(String(archivo.tamano_bytes)) || !Number.isSafeInteger(Number(archivo.tamano_bytes))) {
      throw new Error("Los datos de la carga no son validos.");
    }
    s3 ||= new S3Client({ region: "us-east-2", requestChecksumCalculation: "WHEN_REQUIRED" });
  }
  return {
    async descargar(archivo) {
      prepararCliente(archivo);
      if (typeof archivo.nombre_original !== "string" || !archivo.nombre_original.trim() || archivo.nombre_original.length > 255 || /[\u0000-\u001f\u007f]/.test(archivo.nombre_original)) {
        throw new Error("El nombre del archivo no es valido.");
      }
      const nombre = encodeURIComponent(archivo.nombre_original).replace(/['()*]/g, caracter => `%${caracter.charCodeAt(0).toString(16).toUpperCase()}`);
      const comando = new GetObjectCommand({
        Bucket: bucket,
        Key: archivo.clave_objeto,
        ResponseContentDisposition: `attachment; filename="archivo"; filename*=UTF-8''${nombre}`,
        ResponseContentType: "application/octet-stream",
        ResponseCacheControl: "private, no-store"
      });
      const url = await getSignedUrl(s3, comando, { expiresIn: 300 });
      return { url, metodo: "GET", vence_en_segundos: 300 };
    },
    async firmar(archivo) {
      prepararCliente(archivo);
      const duracion = archivo.vence_en_segundos ?? 300;
      if (!Number.isInteger(duracion) || duracion < 1 || duracion > 300) throw new Error("El vencimiento de la carga no es valido.");
      const comando = new PutObjectCommand({
        Bucket: bucket,
        Key: archivo.clave_objeto,
        ContentType: archivo.tipo_contenido,
        ContentLength: Number(archivo.tamano_bytes),
        IfNoneMatch: "*"
      });
      const url = await getSignedUrl(s3, comando, {
        expiresIn: duracion,
        signableHeaders: new Set(["content-type", "content-length", "if-none-match"])
      });
      return { url, metodo: "PUT", vence_en_segundos: duracion, encabezados: {
        "Content-Type": archivo.tipo_contenido,
        "Content-Length": String(archivo.tamano_bytes),
        "If-None-Match": "*"
      } };
    },
    async comprobar(archivo) {
      prepararCliente(archivo);
      try {
        const datos = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: archivo.clave_objeto }), { abortSignal: AbortSignal.timeout(5000) });
        if (!Number.isSafeInteger(datos.ContentLength) || String(datos.ContentLength) !== String(archivo.tamano_bytes) || datos.ContentType !== archivo.tipo_contenido) {
          throw Object.assign(new Error("El objeto no coincide con los datos registrados."), { estado: 409 });
        }
        return true;
      } catch (error) {
        if (error.$metadata?.httpStatusCode === 404) throw Object.assign(new Error("La carga todavia no existe en el almacenamiento."), { estado: 409 });
        throw error;
      }
    },
    cerrar() {
      s3?.destroy();
    }
  };
}

module.exports = { crearCargasS3 };
