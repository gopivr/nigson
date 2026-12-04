locals {
  p     = data.terraform_remote_state.foundation.outputs.platform
  queue = local.p.queues["experience-projections"]
  ssm   = "arn:aws:ssm:${local.p.region}:${local.p.account_id}:parameter/nigson/${local.p.environment}/experience"
  # Public Experience paths on the API host (ALB allows 5 condition values per rule: 1 host + 4 paths).
  public_paths = [
    "/api/v1/content", "/api/v1/content/*", "/api/v1/enquiries", "/api/v1/newsletter-subscriptions",
    "/api/v1/unsubscribe", "/api/v1/career-opportunities", "/api/v1/career-opportunities/*", "/api/v1/career-upload-sessions",
    "/api/v1/career-upload-sessions/*", "/api/v1/channels", "/api/v1/channels/*", "/api/v1/campaigns",
    "/api/v1/campaigns/*", "/api/v1/seo", "/api/v1/seo/*",
  ]
  path_routes = [for index, paths in chunklist(local.public_paths, 4) : { priority = 20 + index, hosts = [local.p.hostnames.api], paths = paths }]
  # Review reads are public; review writes go to Commerce (purchase proof).
  review_route = { priority = 60, hosts = [local.p.hostnames.api], paths = ["/api/v1/reviews", "/api/v1/reviews/*"], methods = ["GET", "HEAD"] }
  # Upload scanning: Integration reports verdicts to API-136 when the foundation has a
  # scanner; stage without one promotes verified uploads itself ("stage-unscanned").
  scanned = lookup(local.p, "malware_scanning", true) || local.p.environment != "stage"
  # Contact form and newsletter anti-spam: Google reCAPTCHA v3, switched on once the secret
  # key is stored in SSM (/nigson/<env>/experience/NIGSON_LEADS_RECAPTCHA_SECRET) and listed
  # in secret_names. Without it, submissions fail closed with "reCAPTCHA ... not configured".
  recaptcha = contains(var.secret_names, "NIGSON_LEADS_RECAPTCHA_SECRET") ? {
    NIGSON_LEADS_ANTISPAM_MODE       = "google-recaptcha-v3"
    NIGSON_LEADS_RECAPTCHA_HOSTNAMES = local.p.zone_name
    NIGSON_LEADS_RECAPTCHA_ACTION    = "lead_submit"
  } : {}
}

module "experience" {
  source        = "../../modules/owner-service"
  name          = "experience"
  platform      = local.p
  port          = 8082
  image_tag     = var.image_tag
  cpu           = var.cpu
  memory        = var.memory
  desired_count = var.desired_count
  use_spot      = var.use_spot
  routes        = concat(local.path_routes, [local.review_route])

  environment = merge(local.recaptcha, {
    NIGSON_EVENTS_ENABLED       = "true"
    NIGSON_EVENT_QUEUE          = local.queue.url
    NIGSON_EVENT_DLQ            = local.queue.dlq_url
    NIGSON_COMMERCE_PRIVATE_URL = "http://commerce.${local.p.namespace_name}:8081"
    NIGSON_PUBLIC_WEB_BASE_URL  = "https://${local.p.zone_name}"
    # Staff links in lead/quote notification context point at this site.
    NIGSON_LEAD_ADMIN_BASE_URL = "https://${local.p.zone_name}"
    # CMS publication: content is published to the NG market, and published links may
    # only point to this site or the reviewed hosts in content_allowed_hosts.
    NIGSON_CONTENT_MARKET_CODES  = "NG"
    NIGSON_CONTENT_ALLOWED_HOSTS = join(",", distinct(concat([local.p.zone_name], var.content_allowed_hosts)))
    # BP3 private Commerce calls (quote SKU eligibility, distributor entitlement, review
    # purchase proof) all use the Experience workload client.
    NIGSON_QUOTE_CATALOGUE_MODE               = "http"
    NIGSON_QUOTE_CATALOGUE_WORKLOAD_CLIENT_ID = "nigson-experience"
    NIGSON_DISTRIBUTOR_COMMERCE_MODE          = "http"
    NIGSON_DISTRIBUTOR_WORKLOAD_CLIENT_ID     = "nigson-experience"
    NIGSON_PURCHASE_PROOF_ENABLED             = "true"
    NIGSON_PURCHASE_PROOF_CLIENT_ID           = "nigson-experience"
    # Lead/quote submission rate limit in the Experience database; client addresses
    # are taken from X-Forwarded-For only when sent by the ALB subnets.
    NIGSON_LEADS_RATE_LIMIT_MODE     = "database"
    NIGSON_LEADS_TRUSTED_PROXY_CIDRS = join(",", local.p.public_cidrs)
    # Documents (distributor proof, content files): browser uploads to quarantine, the
    # scan verdict (or stage-unscanned) promotes verified bytes to the final buckets.
    NIGSON_FILES_ENABLED        = "true"
    NIGSON_S3_QUARANTINE_BUCKET = local.p.buckets["quarantine"].name
    NIGSON_S3_PUBLIC_BUCKET     = local.p.buckets["public-media"].name
    NIGSON_S3_PRIVATE_BUCKET    = local.p.buckets["private-assets"].name
    NIGSON_S3_KMS_KEY           = local.p.files_kms_key
    NIGSON_FILES_SCAN_MODE      = local.scanned ? "scan" : "none"
    NIGSON_FILES_SCAN_ENABLED   = local.scanned ? "true" : "false"
  })
  settings = var.settings
  secrets = merge(
    { for name in var.secret_names : name => "${local.ssm}/${name}" },
    {
      NIGSON_EXPERIENCE_WORKLOAD_SECRET             = local.p.secrets["clients/experience"]
      NIGSON_QUOTE_CATALOGUE_WORKLOAD_CLIENT_SECRET = local.p.secrets["clients/experience"]
      NIGSON_DISTRIBUTOR_WORKLOAD_CLIENT_SECRET     = local.p.secrets["clients/experience"]
      NIGSON_PURCHASE_PROOF_CLIENT_SECRET           = local.p.secrets["clients/experience"]
      NIGSON_LEADS_RATE_LIMIT_HMAC_KEY              = local.p.secrets["experience/leads_rate_limit_hmac_key"]
    }
  )

  task_policy_statements = [
    { Effect = "Allow", Action = ["sns:Publish"], Resource = local.p.topic_arn },
    { Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"], Resource = local.queue.arn },
    { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = local.queue.dlq_arn },
    # Signs browser uploads to quarantine, verifies them, copies clean versions to final buckets
    # and signs private downloads. Keys are confined to the experience/ prefix of each bucket.
    { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion", "s3:GetObjectTagging", "s3:GetObjectVersionTagging"], Resource = "${local.p.buckets["quarantine"].arn}/${local.p.environment}/experience/*" },
    { Effect = "Allow", Action = ["s3:PutObject", "s3:PutObjectTagging", "s3:GetObject", "s3:GetObjectVersion"], Resource = ["${local.p.buckets["public-media"].arn}/${local.p.environment}/experience/*", "${local.p.buckets["private-assets"].arn}/${local.p.environment}/experience/*"] },
    { Effect = "Allow", Action = ["s3:ListBucket"], Resource = [local.p.buckets["quarantine"].arn, local.p.buckets["public-media"].arn, local.p.buckets["private-assets"].arn] },
    { Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = local.p.files_kms_key },
  ]
}

output "private_url" { value = module.experience.private_url }
