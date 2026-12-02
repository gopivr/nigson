locals {
  p = data.terraform_remote_state.foundation.outputs.platform
  # Fixed checkout wiring; account data, keys and approvals come from SSM (secret_names).
  live = local.p.environment == "prod"
  checkout_environment = var.checkout_enabled ? {
    NIGSON_PROVIDERS_ENABLED            = "true"
    PAYSTACK_MODE                       = local.live ? "LIVE" : "TEST"
    PAYSTACK_BASE_URL                   = "https://api.paystack.co"
    NIGSON_PAYMENT_ENABLED              = "true"
    NIGSON_PAYMENT_RECEIPT_KMS_KEY      = local.p.payment_receipt_key
    NIGSON_PAYMENT_RECEIPT_KEY_REVISION = local.p.payment_receipt_revision
    NIGSON_ORDER_CHECKOUT_ENABLED       = "true"
    NIGSON_ORDER_PAYMENT_MODE           = local.live ? "LIVE" : "TEST"
    NIGSON_CHECKOUT_RETURN_URL          = "https://${local.p.zone_name}/checkout/success"
    NIGSON_PRICING_CHECKOUT_ENABLED     = "true"
    NIGSON_PRICING_PROVIDER_MODE        = local.live ? "LIVE" : "TEST"
    NIGSON_CARRIER_QUOTES_ENABLED       = "true"
    NIGSON_CARRIER_PROVIDER             = "PANDAGO"
    NIGSON_FULFILLMENT_ENABLED          = "true"
    NIGSON_FULFILLMENT_MODE             = local.live ? "LIVE" : "SANDBOX"
  } : {}
  queue = local.p.queues["commerce-domain"]
  ssm   = "arn:aws:ssm:${local.p.region}:${local.p.account_id}:parameter/nigson/${local.p.environment}/commerce"
}

module "commerce" {
  source        = "../../modules/owner-service"
  name          = "commerce"
  platform      = local.p
  port          = 8081
  image_tag     = var.image_tag
  cpu           = var.cpu
  memory        = var.memory
  desired_count = var.desired_count
  use_spot      = var.use_spot
  # Experience rules use lower priorities, so its paths win over /api/v1/*.
  routes = [{ priority = 100, hosts = [local.p.hostnames.api], paths = ["/bff/*", "/api/v1/*", "/wh/*"] }]

  environment = merge(local.checkout_environment, {
    NIGSON_EVENTS_ENABLED       = "true"
    NIGSON_EVENT_QUEUE          = local.queue.url
    NIGSON_EVENT_DLQ            = local.queue.dlq_url
    NIGSON_EXPERIENCE_BASE_URL  = "http://experience.${local.p.namespace_name}:8082"
    NIGSON_INTEGRATION_BASE_URL = "http://integration.${local.p.namespace_name}:8083"
    NIGSON_ACTOR_KMS_KEY        = local.p.actor_key_arn
    NIGSON_ACTOR_KEY_ID         = element(split("/", local.p.actor_key_arn), 1)
    NIGSON_ACTOR_PUBLIC_KEY     = local.p.actor_public_key
    NIGSON_SESSION_KMS_KEY      = local.p.session_key_arn
    NIGSON_SESSION_KEY_REVISION = local.p.session_key_revision
    NIGSON_BFF_CALLBACK         = "https://${local.p.zone_name}/bff/callback"
    NIGSON_BFF_ALLOWED_ORIGINS  = "https://${local.p.zone_name}"
    NIGSON_BFF_RETURN_PATHS     = "/,/account,/shop,/checkout,/admin,/distributor"
    NIGSON_REGISTRATION_ENABLED = "false"
    # BP3 quotes; referral links need a path (RewardService rejects a bare origin).
    NIGSON_QUOTES_ENABLED           = "true"
    NIGSON_REWARD_REFERRAL_BASE_URL = "https://${local.p.zone_name}/referrals/"
    # Staff may enable a market once its tax/returns/retail book/NG delivery drafts are
    # complete. Commerce refuses each flag outside its own environment; prod opens
    # only with market_enablement = true in prod.tfvars.
    NIGSON_STAGE_MARKET_ENABLEMENT = local.p.environment == "stage" ? "true" : "false"
    NIGSON_PROD_MARKET_ENABLEMENT  = local.p.environment == "prod" && var.market_enablement ? "true" : "false"
    # Product files: browser uploads to quarantine, GuardDuty scan, Commerce promotes
    # clean bytes; public images are served by CloudFront under /media/.
    NIGSON_FILES_ENABLED         = "true"
    NIGSON_S3_QUARANTINE_BUCKET  = local.p.buckets["quarantine"].name
    NIGSON_S3_PUBLIC_BUCKET      = local.p.buckets["public-media"].name
    NIGSON_S3_PRIVATE_BUCKET     = local.p.buckets["private-assets"].name
    NIGSON_S3_KMS_KEY            = local.p.files_kms_key
    NIGSON_PUBLIC_ASSET_BASE_URL = "https://${local.p.zone_name}/media/"
    # Stage without a malware scanner (GuardDuty SCP-denied): Commerce promotes each
    # verified upload itself ("stage-unscanned"). Commerce refuses "none" outside stage.
    NIGSON_FILES_SCAN_MODE = lookup(local.p, "malware_scanning", true) || local.p.environment != "stage" ? "scan" : "none"
  })
  settings = var.settings
  secrets = merge(
    { for name in var.secret_names : name => "${local.ssm}/${name}" },
    {
      NIGSON_BFF_CLIENT_SECRET        = local.p.secrets["clients/bff"]
      NIGSON_COMMERCE_WORKLOAD_SECRET = local.p.secrets["clients/commerce"]
      NIGSON_SESSION_WRAPPED_KEY      = local.p.secrets["commerce/session_wrapped_key"]
    },
    var.checkout_enabled ? { NIGSON_PAYMENT_RECEIPT_WRAPPED_KEY = local.p.secrets["commerce/payment_receipt_wrapped_key"] } : {}
  )

  task_policy_statements = concat(var.checkout_enabled ? [
    { Effect = "Allow", Action = ["kms:Decrypt"], Resource = local.p.payment_receipt_key, Condition = { StringEquals = { "kms:EncryptionContext:purpose" = "nigson-commerce-payment-receipts" } } },
    ] : [], [
    { Effect = "Allow", Action = ["sns:Publish"], Resource = local.p.topic_arn },
    { Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"], Resource = local.queue.arn },
    { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = local.queue.dlq_arn },
    { Effect = "Allow", Action = ["kms:Sign"], Resource = local.p.actor_key_arn, Condition = { StringEquals = { "kms:SigningAlgorithm" = "ECDSA_SHA_256", "kms:MessageType" = "DIGEST" } } },
    # Signs browser uploads to quarantine, verifies them, copies clean versions to final buckets.
    { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion", "s3:GetObjectTagging", "s3:GetObjectVersionTagging"], Resource = "${local.p.buckets["quarantine"].arn}/*" },
    { Effect = "Allow", Action = ["s3:PutObject", "s3:PutObjectTagging", "s3:GetObject", "s3:GetObjectVersion"], Resource = ["${local.p.buckets["public-media"].arn}/*", "${local.p.buckets["private-assets"].arn}/*"] },
    { Effect = "Allow", Action = ["s3:ListBucket"], Resource = [local.p.buckets["quarantine"].arn, local.p.buckets["public-media"].arn, local.p.buckets["private-assets"].arn] },
    { Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = local.p.files_kms_key },
    { Effect = "Allow", Action = ["kms:Decrypt"], Resource = local.p.session_key_arn, Condition = { StringEquals = { "kms:EncryptionContext:purpose" = "nigson-commerce-session" } } },
  ])
}

output "private_url" { value = module.commerce.private_url }
