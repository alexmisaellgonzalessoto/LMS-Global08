resource "aws_iam_role_policy" "streaming_reproduccion" {
  count = length(var.streaming_flujos_permitidos) > 0 ? 1 : 0

  name = "lms-global08-reproduccion-clases-${var.environment}"
  role = aws_iam_role.microservicios["streaming"].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "kinesisvideo:GetDataEndpoint",
        "kinesisvideo:GetHLSStreamingSessionURL"
      ]
      Resource = sort(tolist(var.streaming_flujos_permitidos))
      Condition = {
        StringEquals = {
          "aws:RequestedRegion" = var.aws_region
        }
      }
    }]
  })

  lifecycle {
    precondition {
      condition = alltrue([
        for arn in var.streaming_flujos_permitidos :
        split(":", arn)[4] == split(":", aws_cloudwatch_event_bus.lms.arn)[4]
      ])
      error_message = "Los flujos autorizados deben pertenecer a la cuenta del proyecto."
    }
  }
}
