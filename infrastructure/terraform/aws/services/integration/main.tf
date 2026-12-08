# Integration is private: no ALB route, reachable only from Commerce on 8083.
locals {
  # PandaGo endpoints follow the account mode; credentials and approvals come from SSM.
  pandago_live = local.p.environment == "prod"
  delivery_environment = var.delivery_enabled ? {
    PANDAGO_MODE          = local.pandago_live ? "LIVE" : "TEST"
    PANDAGO_BASE_URL      = local.pandago_live ? "https://ondemand-api-glovoapp.deliveryhero.io" : "https://api-infra-eu-central-1.stg.ondemandrider.net"
    PANDAGO_AUTH_BASE_URL = local.pandago_live ? "https://sts.deliveryhero.io" : "https://sts-st.deliveryhero.io"
    PANDAGO_SCOPE         = "pandago.api.ng.*"
  } : {}
  # Upload scanner chosen by the foundation (older foundations only report malware_scanning).
  scanner  = lookup(local.p, "malware_scanner", lookup(local.p, "malware_scanning", true) ? "guardduty" : "none")
  scanning = local.scanner != "none"
  clamav   = local.scanner == "clamav"
  p        = data.terraform_remote_state.foundation.outputs.platform
  queue    = local.p.queues["integration-work"]
  # ADR-038 order/shipping emails; older foundations without the SES set keep it off.
  email       = lookup(local.p, "email", {})
  order_email = var.order_email_enabled && can(local.email.configuration_set) && can(local.email.from)
  # SES may send only as the configured sender, through this identity and configuration set.
  ses_statements = local.order_email ? [{
    Effect    = "Allow", Action = ["ses:SendEmail"], Resource = [local.email.identity_arn, local.email.configuration_arn]
    Condition = { StringEquals = { "ses:FromAddress" = local.email.from } }
  }] : []
  ssm = "arn:aws:ssm:${local.p.region}:${local.p.account_id}:parameter/nigson/${local.p.environment}/integration"
}

data "aws_ecr_image" "clamav" {
  count           = local.clamav ? 1 : 0
  repository_name = "nigson/${local.p.environment}/clamav"
  image_tag       = var.image_tag
}

module "integration" {
  source        = "../../modules/owner-service"
  name          = "integration"
  platform      = local.p
  port          = 8083
  image_tag     = var.image_tag
  cpu           = var.cpu
  memory        = var.memory
  desired_count = var.desired_count
  use_spot      = var.use_spot

  # ClamAV: clamd listens on 127.0.0.1:3310 inside the task; signatures are downloaded
  # at start (through the NAT) and refreshed by freshclam.
  volumes = local.clamav ? ["clamdb", "clamtmp"] : []
  sidecars = { for name, container in {
    clamav = {
      kind         = "sidecar"
      image        = local.clamav ? "${local.p.repositories["clamav"]}@${data.aws_ecr_image.clamav[0].image_digest}" : ""
      mounts       = { "/var/lib/clamav" = "clamdb", "/tmp" = "clamtmp" }
      stop_timeout = 30
    }
  } : name => container if local.clamav }

  environment = merge(local.delivery_environment, {
    NIGSON_EVENTS_ENABLED      = "true"
    NIGSON_EVENT_QUEUE         = local.queue.url
    NIGSON_EVENT_DLQ           = local.queue.dlq_url
    NIGSON_COMMERCE_BASE_URL   = "http://commerce.${local.p.namespace_name}:8081"
    NIGSON_EXPERIENCE_BASE_URL = "http://experience.${local.p.namespace_name}:8082"
    NIGSON_PANDAGO_ENABLED     = var.delivery_enabled ? "true" : "false"
    NIGSON_TERMII_ENABLED      = "false"
    # Upload malware scanning (GuardDuty tags or the ClamAV sidecar -> Commerce API-132).
    # Off where no scanner exists (stage): Commerce then promotes uploads itself.
    NIGSON_PROVIDER_JOBS_ENABLED = local.scanning ? "true" : "false"
    NIGSON_ASSET_SCAN_ENABLED    = local.scanning ? "true" : "false"
    NIGSON_ASSET_SCANNER         = local.clamav ? "clamav" : "guardduty"
    NIGSON_CLAMD_ADDRESS         = "127.0.0.1:3310"
    NIGSON_S3_QUARANTINE_BUCKET  = local.p.buckets["quarantine"].name
    # Order confirmation and shipping emails (ADR-038) from the Keycloak sender address.
    NIGSON_ORDER_EMAIL_ENABLED   = local.order_email ? "true" : "false"
    NIGSON_ORDER_EMAIL_FROM      = local.order_email ? local.email.from : ""
    NIGSON_ORDER_EMAIL_FROM_NAME = "Nigson"
    NIGSON_SES_CONFIGURATION_SET = local.order_email ? local.email.configuration_set : ""
    NIGSON_PUBLIC_SITE_URL       = "https://${local.p.zone_name}"
  })
  settings = var.settings
  secrets = merge(
    { for name in var.secret_names : name => "${local.ssm}/${name}" },
    { NIGSON_INTEGRATION_WORKLOAD_SECRET = local.p.secrets["clients/integration"] }
  )

  task_policy_statements = concat([
    { Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"], Resource = local.queue.arn },
    { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = local.queue.dlq_arn },
    # List the asset's versions, HEAD the pinned version, read its scan tag.
    { Effect = "Allow", Action = ["s3:ListBucket", "s3:ListBucketVersions"], Resource = local.p.buckets["quarantine"].arn },
    { Effect = "Allow", Action = ["s3:GetObjectVersion", "s3:GetObjectVersionTagging"], Resource = "${local.p.buckets["quarantine"].arn}/*" },
    ], [for statement in [
      # ClamAV reads the version's bytes (SSE-KMS) and records its verdict as a version tag.
      { Effect = "Allow", Action = ["s3:PutObjectVersionTagging"], Resource = "${local.p.buckets["quarantine"].arn}/*" },
      { Effect = "Allow", Action = ["kms:Decrypt"], Resource = local.p.files_kms_key,
      Condition = { StringEquals = { "kms:ViaService" = "s3.${local.p.region}.amazonaws.com" } } },
  ] : statement if local.clamav], local.ses_statements)
}

output "private_url" { value = module.integration.private_url }
