# Offline plan with mocked AWS and a synthetic foundation output.
mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
  mock_data "aws_ecr_image" {
    defaults = { image_digest = "sha256:0000000000000000000000000000000000000000000000000000000000000000" }
  }
}

override_data {
  target = data.terraform_remote_state.foundation
  values = {
    outputs = {
      platform = {
        environment          = "stage", region = "eu-west-1", account_id = "123456789012", product_phase = 1
        zone_name            = "stage.synthetic.test", zone_id = "ZSYNTHETIC", log_retention = 7
        hostnames            = { api = "api.stage.synthetic.test", auth = "auth.stage.synthetic.test", identity_admin = "identity-admin.stage.synthetic.test" }
        vpc_id               = "vpc-synthetic", vpc_cidr = "10.40.0.0/16", private_subnets = ["subnet-a", "subnet-b"]
        private_cidrs        = ["10.40.16.0/24", "10.40.17.0/24"], public_cidrs = ["10.40.0.0/24", "10.40.1.0/24"]
        nat_egress_cidr      = "198.51.100.10/32", cluster_name = "nigson-stage"
        cluster_arn          = "arn:aws:ecs:eu-west-1:123456789012:cluster/nigson-stage"
        namespace_id         = "ns-synthetic", namespace_name = "svc.stage.nigson.internal"
        https_listener       = "arn:aws:elasticloadbalancing:eu-west-1:123456789012:listener/app/synthetic/1/2"
        security_groups      = { commerce = "sg-commerce", experience = "sg-experience", integration = "sg-integration", identity = "sg-identity" }
        repositories         = { for name in ["commerce", "experience", "integration", "identity", "migration", "operations"] : name => "123456789012.dkr.ecr.eu-west-1.amazonaws.com/nigson/stage/${name}" }
        database_address     = "nigson-stage.synthetic.eu-west-1.rds.amazonaws.com"
        database_master      = "arn:aws:secretsmanager:eu-west-1:123456789012:secret:rds-synthetic"
        database_ca_pem      = "-----BEGIN CERTIFICATE-----\nsynthetic\n-----END CERTIFICATE-----"
        actor_key_arn        = "arn:aws:kms:eu-west-1:123456789012:key/11111111-1111-1111-1111-111111111111"
        actor_public_key     = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEsynthetic"
        session_key_arn      = "arn:aws:kms:eu-west-1:123456789012:key/22222222-2222-2222-2222-222222222222"
        session_key_revision = "runtime-v1"
        topic_arn            = "arn:aws:sns:eu-west-1:123456789012:nigson-stage-domain-events"
        queues = { for name in ["commerce-domain", "experience-projections", "integration-work"] : name => {
          url     = "https://sqs.eu-west-1.amazonaws.com/123456789012/${name}", arn = "arn:aws:sqs:eu-west-1:123456789012:${name}"
          dlq_url = "https://sqs.eu-west-1.amazonaws.com/123456789012/${name}-dlq", dlq_arn = "arn:aws:sqs:eu-west-1:123456789012:${name}-dlq"
        } }
        frontend_bucket = { name = "nigson-stage-frontend", arn = "arn:aws:s3:::nigson-stage-frontend", regional_domain_name = "nigson-stage-frontend.s3.eu-west-1.amazonaws.com" }
        buckets = { for purpose in ["public-media", "quarantine", "private-assets", "carrier-labels"] : purpose => {
          name                 = "nigson-stage-123456789012-${purpose}", arn = "arn:aws:s3:::nigson-stage-123456789012-${purpose}"
          regional_domain_name = "nigson-stage-123456789012-${purpose}.s3.eu-west-1.amazonaws.com"
        } }
        files_kms_key            = "arn:aws:kms:eu-west-1:123456789012:key/33333333-3333-3333-3333-333333333333"
        payment_receipt_key      = "arn:aws:kms:eu-west-1:123456789012:key/44444444-4444-4444-4444-444444444444"
        payment_receipt_revision = "runtime-v1"
        malware_scanning         = false
        secrets = { for name in ["commerce/migration_password", "commerce/app_password", "experience/migration_password", "experience/app_password",
          "integration/migration_password", "integration/app_password", "identity/database_password", "identity/bootstrap_password",
          "identity/bootstrap_username", "clients/bff", "clients/commerce", "clients/experience", "clients/integration", "experience/leads_rate_limit_hmac_key",
        "commerce/session_wrapped_key", "commerce/payment_receipt_wrapped_key"] : name => "arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/${name}" }
        identity_admin_cidrs = [], nightly_shutdown = false, shutdown_cron = "cron(0 21 * * ? *)", startup_cron = "cron(0 6 * * ? *)"
        email = {
          from              = "no-reply@synthetic.test", smtp_host = "email-smtp.eu-west-1.amazonaws.com", smtp_port = "587"
          identity_arn      = "arn:aws:ses:eu-west-1:123456789012:identity/synthetic.test"
          configuration_set = "nigson-stage-transactional"
          configuration_arn = "arn:aws:ses:eu-west-1:123456789012:configuration-set/nigson-stage-transactional"
        }
      }
    }
  }
}

variables {
  expected_account_id = "123456789012"
  region              = "eu-west-1"
  environment         = "stage"
  state_bucket        = "synthetic-state"
  image_tag           = "0123456789abcdef0123456789abcdef01234567"
}

run "integration_stays_private" {
  command = plan
  assert {
    condition     = length(module.integration.routes) == 0
    error_message = "Integration has no ALB route."
  }
}

run "stage_without_a_scanner_leaves_uploads_to_commerce" {
  command = plan
  assert {
    condition = alltrue([for c in jsondecode(module.integration.task_definition_json) : alltrue([
      # The synthetic foundation reports malware_scanning = false (GuardDuty SCP-denied).
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_ASSET_SCAN_ENABLED=false"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_PROVIDER_JOBS_ENABLED=false"),
    ]) if c.name == "integration"])
    error_message = "Without a scanner, Integration does not run asset scan jobs in stage."
  }
}

run "delivery_uses_pandago_stage_with_ssm_credentials" {
  command = plan
  variables {
    delivery_enabled = true
    secret_names     = ["PANDAGO_PRIVATE_KEY", "PANDAGO_CLIENT_ID"]
  }
  assert {
    condition = alltrue([for c in jsondecode(module.integration.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_PANDAGO_ENABLED=true"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "PANDAGO_MODE=TEST"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "PANDAGO_BASE_URL=https://api-infra-eu-central-1.stg.ondemandrider.net"),
      contains([for s in c.secrets : "${s.name}=${s.valueFrom}"], "PANDAGO_PRIVATE_KEY=arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/integration/PANDAGO_PRIVATE_KEY"),
    ]) if c.name == "integration"])
    error_message = "Delivery uses the PandaGo stage endpoints and reads the key from SSM."
  }
}

run "prod_scans_uploads_with_the_clamav_sidecar" {
  command = plan
  override_data {
    target = data.terraform_remote_state.foundation
    values = {
      outputs = {
        platform = {
          environment          = "prod", region = "eu-west-1", account_id = "123456789012", product_phase = 1
          zone_name            = "stage.synthetic.test", zone_id = "ZSYNTHETIC", log_retention = 7
          hostnames            = { api = "api.stage.synthetic.test", auth = "auth.stage.synthetic.test", identity_admin = "identity-admin.stage.synthetic.test" }
          vpc_id               = "vpc-synthetic", vpc_cidr = "10.40.0.0/16", private_subnets = ["subnet-a", "subnet-b"]
          private_cidrs        = ["10.40.16.0/24", "10.40.17.0/24"], public_cidrs = ["10.40.0.0/24", "10.40.1.0/24"]
          nat_egress_cidr      = "198.51.100.10/32", cluster_name = "nigson-stage"
          cluster_arn          = "arn:aws:ecs:eu-west-1:123456789012:cluster/nigson-stage"
          namespace_id         = "ns-synthetic", namespace_name = "svc.stage.nigson.internal"
          https_listener       = "arn:aws:elasticloadbalancing:eu-west-1:123456789012:listener/app/synthetic/1/2"
          security_groups      = { commerce = "sg-commerce", experience = "sg-experience", integration = "sg-integration", identity = "sg-identity" }
          repositories         = { for name in ["commerce", "experience", "integration", "identity", "migration", "operations", "clamav"] : name => "123456789012.dkr.ecr.eu-west-1.amazonaws.com/nigson/stage/${name}" }
          database_address     = "nigson-stage.synthetic.eu-west-1.rds.amazonaws.com"
          database_master      = "arn:aws:secretsmanager:eu-west-1:123456789012:secret:rds-synthetic"
          database_ca_pem      = "-----BEGIN CERTIFICATE-----\nsynthetic\n-----END CERTIFICATE-----"
          actor_key_arn        = "arn:aws:kms:eu-west-1:123456789012:key/11111111-1111-1111-1111-111111111111"
          actor_public_key     = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEsynthetic"
          session_key_arn      = "arn:aws:kms:eu-west-1:123456789012:key/22222222-2222-2222-2222-222222222222"
          session_key_revision = "runtime-v1"
          topic_arn            = "arn:aws:sns:eu-west-1:123456789012:nigson-stage-domain-events"
          queues = { for name in ["commerce-domain", "experience-projections", "integration-work"] : name => {
            url     = "https://sqs.eu-west-1.amazonaws.com/123456789012/${name}", arn = "arn:aws:sqs:eu-west-1:123456789012:${name}"
            dlq_url = "https://sqs.eu-west-1.amazonaws.com/123456789012/${name}-dlq", dlq_arn = "arn:aws:sqs:eu-west-1:123456789012:${name}-dlq"
          } }
          frontend_bucket = { name = "nigson-stage-frontend", arn = "arn:aws:s3:::nigson-stage-frontend", regional_domain_name = "nigson-stage-frontend.s3.eu-west-1.amazonaws.com" }
          buckets = { for purpose in ["public-media", "quarantine", "private-assets", "carrier-labels"] : purpose => {
            name                 = "nigson-stage-123456789012-${purpose}", arn = "arn:aws:s3:::nigson-stage-123456789012-${purpose}"
            regional_domain_name = "nigson-stage-123456789012-${purpose}.s3.eu-west-1.amazonaws.com"
          } }
          files_kms_key            = "arn:aws:kms:eu-west-1:123456789012:key/33333333-3333-3333-3333-333333333333"
          payment_receipt_key      = "arn:aws:kms:eu-west-1:123456789012:key/44444444-4444-4444-4444-444444444444"
          payment_receipt_revision = "runtime-v1"
          malware_scanning         = true
          malware_scanner          = "clamav"
          secrets = { for name in ["commerce/migration_password", "commerce/app_password", "experience/migration_password", "experience/app_password",
            "integration/migration_password", "integration/app_password", "identity/database_password", "identity/bootstrap_password",
            "identity/bootstrap_username", "clients/bff", "clients/commerce", "clients/experience", "clients/integration", "experience/leads_rate_limit_hmac_key",
          "commerce/session_wrapped_key", "commerce/payment_receipt_wrapped_key"] : name => "arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/${name}" }
          identity_admin_cidrs = [], nightly_shutdown = false, shutdown_cron = "cron(0 21 * * ? *)", startup_cron = "cron(0 6 * * ? *)"
        }
      }
    }
  }
  variables {
    environment = "prod"
    cpu         = 1024
    memory      = 3072
  }
  assert {
    condition = alltrue([for c in jsondecode(module.integration.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_ASSET_SCAN_ENABLED=true"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_PROVIDER_JOBS_ENABLED=true"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_ASSET_SCANNER=clamav"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_CLAMD_ADDRESS=127.0.0.1:3310"),
    ]) if c.name == "integration"])
    error_message = "Prod Integration scans uploads with the task-local clamd."
  }
  assert {
    condition     = one([for c in jsondecode(module.integration.task_definition_json) : c if c.name == "clamav"]).essential == false && one([for c in jsondecode(module.integration.task_definition_json) : c if c.name == "clamav"]).readonlyRootFilesystem == true && length(one([for c in jsondecode(module.integration.task_definition_json) : c if c.name == "clamav"]).portMappings) == 0
    error_message = "clamd runs as a read-only, non-essential sidecar with no published port."
  }
  assert {
    condition     = toset([for m in one([for c in jsondecode(module.integration.task_definition_json) : c if c.name == "clamav"]).mountPoints : m.containerPath]) == toset(["/var/lib/clamav", "/tmp"])
    error_message = "clamd writes only its signature and temporary volumes."
  }
}

run "order_emails_send_through_ses_only_as_the_configured_sender" {
  command = plan
  variables {
    order_email_enabled = true
  }
  assert {
    condition = alltrue([for c in jsondecode(module.integration.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_ORDER_EMAIL_ENABLED=true"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_ORDER_EMAIL_FROM=no-reply@synthetic.test"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_SES_CONFIGURATION_SET=nigson-stage-transactional"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_PUBLIC_SITE_URL=https://stage.synthetic.test"),
      !contains([for s in c.secrets : s.name], "SMTP_PASSWORD"),
    ]) if c.name == "integration"])
    error_message = "Order emails use the SES API with the task role, the Keycloak sender and the transactional set."
  }
  assert {
    condition = one([for s in local.ses_statements : s]).Condition.StringEquals["ses:FromAddress"] == "no-reply@synthetic.test" && toset(one([for s in local.ses_statements : s]).Resource) == toset([
      "arn:aws:ses:eu-west-1:123456789012:identity/synthetic.test", "arn:aws:ses:eu-west-1:123456789012:configuration-set/nigson-stage-transactional"
    ]) && one([for s in local.ses_statements : s]).Action == ["ses:SendEmail"]
    error_message = "The task role may call ses:SendEmail only as the sender, on the identity and configuration set."
  }
}

run "order_emails_are_off_unless_enabled" {
  command = plan
  assert {
    condition     = length(local.ses_statements) == 0 && alltrue([for c in jsondecode(module.integration.task_definition_json) : contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_ORDER_EMAIL_ENABLED=false") if c.name == "integration"])
    error_message = "Without order_email_enabled there is no SES permission and the worker is off."
  }
}
