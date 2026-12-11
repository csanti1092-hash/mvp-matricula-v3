# Capa bronze en AWS (D13): todos los eventos del bus -> SQS -> Lambda archivador-bronze -> S3
# (JSON por línea, gzip). El exportador por lotes (Lambda) los carga cada hora en BigQuery (GCP).

# Creado con la AWS CLI (Learner Lab niega s3:GetBucketObjectLockConfiguration; ver modulos/bucket_s3_cli).
module "bucket_bronze" {
  source             = "../bucket_s3_cli"
  nombre             = "${local.p}-bronze-${local.cuenta}"
  region             = local.region
  vaciar_al_destruir = true
  etiquetas          = { Proyecto = "matricula-digital", Dominio = "analitica", Capa = "bronze" }
}

resource "aws_s3_bucket_public_access_block" "bronze" {
  bucket                  = module.bucket_bronze.nombre
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "bronze" {
  bucket = module.bucket_bronze.nombre
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "aws:kms"
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "bronze" {
  bucket = module.bucket_bronze.nombre
  rule {
    id     = "expirar-bronze"
    status = "Enabled"
    filter {}
    expiration {
      days = 90
    }
  }
}

# v4.1: sin Data Firehose (el plan gratuito de AWS no lo incluye).
# Regla del bus -> cola SQS (acumula hasta 60 s o 100 eventos) -> Lambda archivador-bronze, que escribe
# un objeto gzip con un JSON por línea en eventos/anio=/mes=/dia=/: el mismo formato y las mismas
# carpetas que dejaba Firehose, así que el exportador a BigQuery no cambia.
resource "aws_sqs_queue" "bronze_dlq" {
  name                      = local.colas.bronze_dlq
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
  tags                      = { Dominio = "analitica", Capa = "bronze" }
}

resource "aws_sqs_queue" "bronze" {
  name                       = local.colas.bronze
  visibility_timeout_seconds = 420 # 6 veces el timeout de la Lambda (60 s) + la ventana de 60 s
  message_retention_seconds  = 345600
  sqs_managed_sse_enabled    = true
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.bronze_dlq.arn
    maxReceiveCount     = 5
  })
  tags = { Dominio = "analitica", Capa = "bronze" }
}

data "aws_iam_policy_document" "cola_bronze_desde_eventbridge" {
  statement {
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.bronze.arn]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_event_rule.bronze.arn]
    }
  }
}

resource "aws_sqs_queue_policy" "bronze" {
  queue_url = aws_sqs_queue.bronze.id
  policy    = data.aws_iam_policy_document.cola_bronze_desde_eventbridge.json
}

resource "aws_cloudwatch_event_rule" "bronze" {
  name           = "${local.p}-bronze"
  event_bus_name = aws_cloudwatch_event_bus.matricula.name
  event_pattern  = jsonencode({ source = [{ prefix = "nexo." }] })
}

resource "aws_cloudwatch_event_target" "bronze" {
  rule           = aws_cloudwatch_event_rule.bronze.name
  event_bus_name = aws_cloudwatch_event_bus.matricula.name
  arn            = aws_sqs_queue.bronze.arn
  dead_letter_config {
    arn = aws_sqs_queue.eventos_dlq.arn
  }
}

resource "aws_lambda_event_source_mapping" "archivador_bronze" {
  event_source_arn                   = aws_sqs_queue.bronze.arn
  function_name                      = aws_lambda_function.fn["archivador-bronze"].arn
  batch_size                         = 100
  maximum_batching_window_in_seconds = 60
  function_response_types            = ["ReportBatchItemFailures"]
  depends_on                         = [aws_sqs_queue_policy.bronze]
}

# Usuario de solo lectura del bucket bronze para BigQuery Data Transfer Service (GCP).
resource "aws_iam_user" "transfer" {
  count = var.crear_usuario_transfer && local.crear_roles ? 1 : 0
  name  = "${local.p}-bigquery-transfer"
  tags  = { Dominio = "analitica", Uso = "BigQuery Data Transfer Service" }
}

resource "aws_iam_user_policy" "transfer" {
  count = length(aws_iam_user.transfer)
  name  = "leer-bronze"
  user  = aws_iam_user.transfer[0].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketLocation"], Resource = module.bucket_bronze.arn },
      { Effect = "Allow", Action = ["s3:GetObject"], Resource = "${module.bucket_bronze.arn}/*" },
      { Effect = "Allow", Action = ["kms:Decrypt"], Resource = "*" }
    ]
  })
}

resource "aws_iam_access_key" "transfer" {
  count = length(aws_iam_user.transfer)
  user  = aws_iam_user.transfer[0].name
}
