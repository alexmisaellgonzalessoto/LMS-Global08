resource "aws_lambda_permission" "s3_procesador_archivos" {
  statement_id   = "PermitirCargasMaterialesDesdeS3"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.procesador_archivos.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = aws_s3_bucket.materiales.arn
  source_account = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
}
