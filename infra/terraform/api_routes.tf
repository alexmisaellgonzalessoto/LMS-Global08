resource "aws_apigatewayv2_route" "microservicios" {
  for_each = toset(flatten([
    for servicio in keys(aws_lb_target_group.microservicios) : [
      "ANY /api/${servicio}",
      "ANY /api/${servicio}/{proxy+}"
    ]
  ]))

  api_id             = aws_apigatewayv2_api.lms.id
  route_key          = each.value
  target             = "integrations/${aws_apigatewayv2_integration.balanceador.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}
