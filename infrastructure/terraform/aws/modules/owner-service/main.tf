# A Java owner service (commerce, experience, integration): the owner's schema
# migration runs as an init container, then the application starts.
terraform {
  required_version = ">= 1.12.2, < 2.0.0"
  required_providers {
    aws = { source = "hashicorp/aws", version = "6.15.0" }
  }
}

variable "name" { type = string }
variable "platform" { type = any }
variable "port" { type = number }
variable "image_tag" { type = string }
variable "cpu" { type = number }
variable "memory" { type = number }
variable "desired_count" { type = number }
variable "use_spot" { type = bool }
variable "routes" {
  type    = any
  default = []
}
variable "environment" {
  description = "Service-specific infrastructure values, merged over the common owner defaults."
  type        = map(string)
  default     = {}
}
variable "settings" {
  description = "Reviewed operator settings; they win over defaults but not over the security/database bindings."
  type        = map(string)
  default     = {}
}
variable "secrets" {
  description = "Env name -> secret ARN for the application container."
  type        = map(string)
  default     = {}
}
variable "task_policy_statements" {
  type    = any
  default = []
}
variable "sidecars" {
  description = "Extra non-essential containers (fargate-service container objects with kind = \"sidecar\")."
  type        = any
  default     = {}
}
variable "volumes" {
  description = "Task volumes; tmp is always present."
  type        = list(string)
  default     = []
}

locals {
  p     = var.platform
  realm = "nigson-${local.p.environment}"
  # The actor key ID is the KMS key ID; receivers pin its public key.
  actor_key_id = element(split("/", local.p.actor_key_arn), 1)
  issuer       = "https://${local.p.hostnames.auth}/realms/${local.realm}"
}

data "aws_ecr_image" "application" {
  repository_name = "nigson/${local.p.environment}/${var.name}"
  image_tag       = var.image_tag
}

data "aws_ecr_image" "migration" {
  repository_name = "nigson/${local.p.environment}/migration"
  image_tag       = var.image_tag
}

module "service" {
  source        = "../fargate-service"
  name          = var.name
  platform      = local.p
  port          = var.port
  cpu           = var.cpu
  memory        = var.memory
  desired_count = var.desired_count
  use_spot      = var.use_spot
  routes        = var.routes
  volumes       = distinct(concat(["tmp"], var.volumes))
  containers = merge(var.sidecars, {
    migration = {
      kind         = "init"
      image        = "${local.p.repositories.migration}@${data.aws_ecr_image.migration.image_digest}"
      stop_timeout = 120
      environment = {
        APP_ENV                 = local.p.environment
        MIGRATION_OWNER         = var.name
        MIGRATION_RELEASE       = "BP${local.p.product_phase}"
        MIGRATION_EXPECTED_HOST = local.p.database_address
        MIGRATION_JDBC_URL      = "jdbc:postgresql://${local.p.database_address}:5432/nigson?sslmode=verify-full"
        MIGRATION_ROOT          = "/app/source"
        MIGRATION_DB_CA_PEM     = local.p.database_ca_pem
      }
      secrets = { MIGRATION_PASSWORD = local.p.secrets["${var.name}/migration_password"] }
    }
    (var.name) = {
      kind         = "main"
      image        = "${local.p.repositories[var.name]}@${data.aws_ecr_image.application.image_digest}"
      health_check = ["CMD", "java", "-cp", "/app/probe", "HealthProbe"]
      environment = merge(
        {
          AWS_REGION                = local.p.region
          NIGSON_AWS_REGION         = local.p.region
          NIGSON_ENVIRONMENT        = local.p.environment
          NIGSON_PRODUCT_PHASE      = tostring(local.p.product_phase)
          SCHEMA_RELEASE            = "BP${local.p.product_phase}"
          SERVER_PORT               = tostring(var.port)
          NIGSON_OIDC_ISSUER        = local.issuer
          NIGSON_OIDC_JWKS          = "${local.issuer}/protocol/openid-connect/certs"
          NIGSON_PRIVATE_PEER_CIDRS = join(",", local.p.private_cidrs)
          NIGSON_ACTOR_PUBLIC_KEYS  = jsonencode({ (local.actor_key_id) = local.p.actor_public_key })
          NIGSON_PROBLEM_TYPE_BASE  = "https://${local.p.hostnames.api}/problems"
          NIGSON_EVENT_TOPIC        = local.p.topic_arn
          LAUNCH_MARKET             = "NG"
          LAUNCH_COUNTRY            = "NG"
          LAUNCH_CURRENCY           = "NGN"
          NIGSON_PROVIDERS_ENABLED  = "false"
          NIGSON_FILES_ENABLED      = "false"
        },
        var.environment,
        var.settings,
        {
          # Security and database identity are bound to infrastructure, never overridable.
          APP_ENV                 = local.p.environment
          NIGSON_SECURITY_ENABLED = "true"
          NIGSON_DB_USER          = "nigson_${var.name}_app"
          NIGSON_JDBC_URL         = "jdbc:postgresql://${local.p.database_address}:5432/nigson?sslmode=verify-full&sslrootcert=/tmp/nigson-rds-ca.pem&currentSchema=${var.name}"
          NIGSON_DB_CA_PEM        = local.p.database_ca_pem
        }
      )
      secrets = merge(var.secrets, { NIGSON_DB_PASSWORD = local.p.secrets["${var.name}/app_password"] })
    }
  })
  task_policy_statements = var.task_policy_statements
}

output "private_url" { value = module.service.private_url }
output "service_name" { value = module.service.service_name }
output "task_definition_json" { value = module.service.task_definition_json }
output "routes" { value = module.service.routes }
