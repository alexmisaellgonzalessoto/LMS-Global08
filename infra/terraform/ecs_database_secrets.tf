resource "aws_iam_role_policy" "ecs_execution_database" {
  name = "lms-global08-credenciales-ecs-${var.environment}"
  role = aws_iam_role.ecs_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "secretsmanager:GetSecretValue"
      Resource = distinct(values(var.microservicios_db_secret_arns))
      Condition = {
        StringEquals = {
          "aws:RequestedRegion" = var.aws_region
          "aws:ResourceAccount" = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
        }
      }
    }]
  })
}
