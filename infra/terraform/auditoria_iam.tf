resource "aws_iam_role" "auditoria" {
  name = "lms-global08-auditoria-${var.environment}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "lambda.amazonaws.com"
      }
      Action = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "auditoria_registros" {
  name = "lms-global08-registros-auditoria-${var.environment}"
  role = aws_iam_role.auditoria.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.auditoria.arn}:*"
    }]
  })
}
