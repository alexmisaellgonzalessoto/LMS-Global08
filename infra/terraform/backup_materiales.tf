resource "aws_iam_role" "backup_materiales" {
  name = "lms-global08-respaldos-materiales-${var.environment}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "backup.amazonaws.com"
      }
      Action = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "backup_materiales" {
  role       = aws_iam_role.backup_materiales.name
  policy_arn = "arn:aws:iam::aws:policy/AWSBackupServiceRolePolicyForS3Backup"
}

resource "aws_s3_bucket_notification" "materiales" {
  bucket      = aws_s3_bucket.materiales.id
  eventbridge = true

  lambda_function {
    id                  = "procesar-archivos-cargados"
    lambda_function_arn = aws_lambda_function.procesador_archivos.arn
    events              = ["s3:ObjectCreated:Put"]
    filter_prefix       = "instituciones/"
  }

  depends_on = [
    aws_lambda_permission.s3_procesador_archivos,
    aws_lambda_function_event_invoke_config.procesador_archivos
  ]
}

resource "aws_backup_selection" "materiales" {
  name         = "lms-global08-respaldo-materiales-${var.environment}"
  plan_id      = aws_backup_plan.lms.id
  iam_role_arn = aws_iam_role.backup_materiales.arn
  resources    = [aws_s3_bucket.materiales.arn]

  depends_on = [
    aws_iam_role_policy_attachment.backup_materiales,
    aws_s3_bucket_versioning.materiales,
    aws_s3_bucket_notification.materiales
  ]
}
