resource "aws_iam_role_policy" "archivos_materiales" {
  name = "lms-global08-acceso-materiales-${var.environment}"
  role = aws_iam_role.microservicios["archivos"].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = ["s3:GetObject", "s3:PutObject"]
      Resource = [
        "${aws_s3_bucket.materiales.arn}/instituciones/*/cursos/*/archivos/*",
        "${aws_s3_bucket.materiales.arn}/instituciones/*/entregas/*/archivos/*"
      ]
    }]
  })
}
