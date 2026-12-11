# Login por usuario con Amazon Cognito (v4).
# - Cada alumno ingresa con su código y contraseña; Operaciones TI y Mesa de Ayuda con su usuario.
# - API Gateway valida el JWT (firma, emisor, audiencia y vencimiento) en /movil, /mesa y /admin;
#   cada Lambda autoriza por grupo (estudiantes, operaciones, mesa-ayuda).
# - Usuarios de demostración creados por Terraform con una contraseña común (salida clave_demo).

locals {
  cognito = var.habilitar_login

  usuarios_demo = {
    "20231001" = { nombre = "Ana Torres", grupo = "estudiantes" }
    "20231002" = { nombre = "Bruno Díaz", grupo = "estudiantes" }
    "20231003" = { nombre = "Carmen Ríos", grupo = "estudiantes" }
    "20231004" = { nombre = "Diego Huamán", grupo = "estudiantes" }
    "operador" = { nombre = "Operaciones TI", grupo = "operaciones" }
    "mesa"     = { nombre = "Mesa de Ayuda", grupo = "mesa-ayuda" }
  }
  grupos_cognito = {
    "estudiantes" = "Alumnos: solo ven y operan su propia matrícula"
    "operaciones" = "Operaciones TI: campaña, pruebas de caos, métricas y acceso total"
    "mesa-ayuda"  = "Mesa de Ayuda: trazabilidad, SAGA y salud de dependencias"
  }
}

resource "aws_cognito_user_pool" "usuarios" {
  count = local.cognito ? 1 : 0
  name  = "${local.p}-usuarios"

  username_configuration {
    case_sensitive = false
  }
  password_policy {
    minimum_length                   = 8
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = false
    temporary_password_validity_days = 7
  }
  # Solo los administradores crean cuentas (en producción las crearía el Sistema Académico).
  admin_create_user_config {
    allow_admin_create_user_only = true
  }
  account_recovery_setting {
    recovery_mechanism {
      name     = "admin_only"
      priority = 1
    }
  }
  deletion_protection = "INACTIVE"
  tags                = { Dominio = "identidad" }
}

resource "aws_cognito_user_pool_client" "consola" {
  count        = local.cognito ? 1 : 0
  name         = "${local.p}-consola"
  user_pool_id = aws_cognito_user_pool.usuarios[0].id

  generate_secret               = false # cliente público (navegador): sin secreto
  explicit_auth_flows           = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true
  id_token_validity             = 60
  access_token_validity         = 60
  refresh_token_validity        = 1
  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "days"
  }
}

resource "aws_cognito_user_group" "grupo" {
  for_each     = local.cognito ? local.grupos_cognito : {}
  name         = each.key
  description  = each.value
  user_pool_id = aws_cognito_user_pool.usuarios[0].id
}

resource "aws_cognito_user" "demo" {
  for_each       = local.cognito ? local.usuarios_demo : {}
  user_pool_id   = aws_cognito_user_pool.usuarios[0].id
  username       = each.key
  password       = var.clave_demo # contraseña permanente: no pide cambio en el primer ingreso
  message_action = "SUPPRESS"     # no envía correo de bienvenida
  attributes = {
    name = each.value.nombre
  }
}

resource "aws_cognito_user_in_group" "demo" {
  for_each     = local.cognito ? local.usuarios_demo : {}
  user_pool_id = aws_cognito_user_pool.usuarios[0].id
  group_name   = aws_cognito_user_group.grupo[each.value.grupo].name
  username     = aws_cognito_user.demo[each.key].username
}
