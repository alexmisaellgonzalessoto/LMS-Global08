resource "aws_iam_role_policy" "eventos_tareas" {
  name = "lms-global08-publicar-eventos-${var.environment}"
  role = aws_iam_role.microservicios["tareas"].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["events:PutEvents"]
      Resource = aws_cloudwatch_event_bus.lms.arn
    }]
  })
}
