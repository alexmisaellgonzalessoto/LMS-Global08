resource "aws_cognito_user_group" "roles" {
  for_each = {
    administradores          = "Administradores de la plataforma LMS."
    responsables_institucion = "Responsables de la gestion de cada institucion."
    docentes                 = "Docentes de las instituciones del LMS."
    estudiantes              = "Estudiantes de las instituciones del LMS."
  }

  name         = each.key
  user_pool_id = aws_cognito_user_pool.lms.id
  description  = each.value
}
