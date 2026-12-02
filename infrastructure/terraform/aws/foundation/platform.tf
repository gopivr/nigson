resource "aws_ecs_cluster" "main" {
  name = local.prefix
  setting {
    name  = "containerInsights"
    value = "disabled"
  }
}

resource "aws_ecs_cluster_capacity_providers" "main" {
  cluster_name       = aws_ecs_cluster.main.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]
  default_capacity_provider_strategy {
    capacity_provider = "FARGATE_SPOT"
    weight            = 1
  }
}

# Private service names: <service>.svc.<env>.nigson.internal
resource "aws_service_discovery_private_dns_namespace" "services" {
  name = "svc.${var.environment}.nigson.internal"
  vpc  = aws_vpc.main.id
}

locals {
  repositories = concat(["commerce", "experience", "integration", "identity", "migration", "operations"], var.malware_scanner == "clamav" ? ["clamav"] : [])
}

resource "aws_ecr_repository" "service" {
  for_each             = toset(local.repositories)
  name                 = "nigson/${var.environment}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = !var.protect_data
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_ecr_lifecycle_policy" "service" {
  for_each   = aws_ecr_repository.service
  repository = each.value.name
  policy = jsonencode({ rules = [{
    rulePriority = 1, description = "Keep the latest 10 images for rollback",
    selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 10 },
    action       = { type = "expire" }
  }] })
}

# Actor delegation signing (asymmetric; public key is pinned in every receiver).
resource "aws_kms_key" "actor" {
  description              = "Nigson ${var.environment} actor delegation signing"
  key_usage                = "SIGN_VERIFY"
  customer_master_key_spec = "ECC_NIST_P256"
  deletion_window_in_days  = 7
}

data "aws_kms_public_key" "actor" {
  key_id = aws_kms_key.actor.arn
}

# BFF session data-key wrapping (symmetric).
resource "aws_kms_key" "session" {
  description             = "Nigson ${var.environment} BFF session key wrapping"
  enable_key_rotation     = true
  deletion_window_in_days = 7
}

# Domain events: one SNS topic fanning out to one SQS queue (+DLQ) per consumer.
locals {
  queue_filters = jsondecode(file("${path.module}/messaging-filters.json"))[tostring(var.product_phase)]
}

resource "aws_sns_topic" "domain" {
  name              = "${local.prefix}-domain-events"
  kms_master_key_id = "alias/aws/sns"
}

resource "aws_sqs_queue" "dead" {
  for_each                  = local.queue_filters
  name                      = "${local.prefix}-${each.key}-dlq"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

resource "aws_sqs_queue" "consumer" {
  for_each                   = local.queue_filters
  name                       = "${local.prefix}-${each.key}"
  visibility_timeout_seconds = 120
  receive_wait_time_seconds  = 20
  message_retention_seconds  = 345600
  sqs_managed_sse_enabled    = true
  redrive_policy             = jsonencode({ deadLetterTargetArn = aws_sqs_queue.dead[each.key].arn, maxReceiveCount = 5 })
}

resource "aws_sqs_queue_policy" "consumer" {
  for_each  = local.queue_filters
  queue_url = aws_sqs_queue.consumer[each.key].url
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect   = "Allow", Principal = { Service = "sns.amazonaws.com" }, Action = "sqs:SendMessage",
    Resource = aws_sqs_queue.consumer[each.key].arn, Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.domain.arn } }
  }] })
}

resource "aws_sns_topic_subscription" "consumer" {
  for_each             = local.queue_filters
  topic_arn            = aws_sns_topic.domain.arn
  protocol             = "sqs"
  endpoint             = aws_sqs_queue.consumer[each.key].arn
  raw_message_delivery = true
  filter_policy_scope  = "MessageBody"
  filter_policy        = jsonencode(each.value)
  depends_on           = [aws_sqs_queue_policy.consumer]
}

# Owner data buckets (private, encrypted). Services get access in their own roots.
locals {
  bucket_purposes = ["public-media", "quarantine", "private-assets", "carrier-labels"]
}

resource "aws_s3_bucket" "data" {
  for_each      = toset(local.bucket_purposes)
  bucket        = "${local.prefix}-${var.expected_account_id}-${each.key}"
  force_destroy = !var.protect_data
}

resource "aws_s3_bucket_public_access_block" "data" {
  for_each                = aws_s3_bucket.data
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "data" {
  for_each = aws_s3_bucket.data
  bucket   = each.value.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_versioning" "data" {
  for_each = aws_s3_bucket.data
  bucket   = each.value.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_lifecycle_configuration" "data" {
  for_each = aws_s3_bucket.data
  bucket   = each.value.id
  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration { noncurrent_days = 30 }
    abort_incomplete_multipart_upload { days_after_initiation = 7 }
  }
}

resource "aws_s3_bucket_policy" "data" {
  for_each = aws_s3_bucket.data
  bucket   = each.value.id
  policy = jsonencode({ Version = "2012-10-17", Statement = concat([{
    Sid      = "TlsOnly", Effect = "Deny", Principal = "*", Action = "s3:*",
    Resource = [each.value.arn, "${each.value.arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }], each.key != "public-media" ? [] : [{
    # Product images are read only through this account's CloudFront distributions (OAC).
    Sid       = "CloudFrontRead", Effect = "Allow", Principal = { Service = "cloudfront.amazonaws.com" }, Action = "s3:GetObject",
    Resource  = "${each.value.arn}/*",
    Condition = { StringEquals = { "aws:SourceAccount" = var.expected_account_id }, ArnLike = { "aws:SourceArn" = "arn:aws:cloudfront::${var.expected_account_id}:distribution/*" } }
  }]) })
  depends_on = [aws_s3_bucket_public_access_block.data]
}
