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

run "commerce_wiring" {
  command = plan
  variables {
    settings     = { NIGSON_SECURITY_ENABLED = "false", NIGSON_PROVIDERS_ENABLED = "true" }
    secret_names = ["PAYSTACK_SECRET_KEY"]
  }
  assert {
    condition     = toset([for c in jsondecode(module.commerce.task_definition_json) : c.name]) == toset(["migration", "commerce"]) && one([for c in jsondecode(module.commerce.task_definition_json) : c.dependsOn if c.name == "commerce"])[0].containerName == "migration"
    error_message = "Owner migration init container precedes the application."
  }
  assert {
    condition     = one([for c in jsondecode(module.commerce.task_definition_json) : { for e in c.environment : e.name => e.value } if c.name == "commerce"]).NIGSON_SECURITY_ENABLED == "true"
    error_message = "Settings cannot disable security."
  }
  assert {
    condition     = one([for c in jsondecode(module.commerce.task_definition_json) : { for e in c.environment : e.name => e.value } if c.name == "commerce"]).NIGSON_PROVIDERS_ENABLED == "true"
    error_message = "Reviewed settings override defaults."
  }
  assert {
    condition     = contains([for c in jsondecode(module.commerce.task_definition_json) : [for s in c.secrets : s.valueFrom] if c.name == "commerce"][0], "arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/commerce/PAYSTACK_SECRET_KEY")
    error_message = "Operator secrets resolve to SSM parameters."
  }
}

run "secrets_are_rejected_in_settings" {
  command = plan
  variables {
    settings = { PAYSTACK_SECRET_KEY = "sk_test_value" }
  }
  expect_failures = [var.settings]
}

run "referral_base_has_the_path_commerce_requires" {
  command = plan
  assert {
    # RewardService accepts https URLs whose path matches /[A-Za-z0-9/_-]{0,120}.
    condition = alltrue([for c in jsondecode(module.commerce.task_definition_json) :
      alltrue([for e in c.environment : can(regex("^https://[a-z0-9.-]+/[A-Za-z0-9/_-]{0,120}$", e.value)) if e.name == "NIGSON_REWARD_REFERRAL_BASE_URL"])
    if c.name == "commerce"])
    error_message = "The referral base URL must be https with a path, or Commerce fails to start."
  }
}

run "market_enablement_is_stage_only" {
  command = plan
  assert {
    condition = alltrue([for c in jsondecode(module.commerce.task_definition_json) :
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_STAGE_MARKET_ENABLEMENT=true")
    if c.name == "commerce"])
    error_message = "Stage commerce can enable a fully configured market."
  }
}

run "files_use_the_foundation_buckets_and_key" {
  command = plan
  assert {
    condition = alltrue([for c in jsondecode(module.commerce.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_FILES_ENABLED=true"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_S3_QUARANTINE_BUCKET=nigson-stage-123456789012-quarantine"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_S3_KMS_KEY=arn:aws:kms:eu-west-1:123456789012:key/33333333-3333-3333-3333-333333333333"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_PUBLIC_ASSET_BASE_URL=https://stage.synthetic.test/media/"),
    ]) if c.name == "commerce"])
    error_message = "Commerce file storage is wired to the foundation buckets, key and CDN path."
  }
}

run "stage_without_a_scanner_promotes_uploads_in_commerce" {
  command = plan
  assert {
    condition = alltrue([for c in jsondecode(module.commerce.task_definition_json) :
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_FILES_SCAN_MODE=none")
    if c.name == "commerce"])
    error_message = "Stage without GuardDuty promotes verified uploads directly."
  }
}

run "checkout_reads_provider_data_from_ssm_and_uses_test_modes_in_stage" {
  command = plan
  variables {
    checkout_enabled = true
    secret_names     = ["PAYSTACK_SECRET_KEY", "NIGSON_ORDER_MERCHANT_ACCOUNT", "NIGSON_CARRIER_ACCOUNT_FINGERPRINT"]
  }
  assert {
    condition = alltrue([for c in jsondecode(module.commerce.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "PAYSTACK_MODE=TEST"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_FULFILLMENT_MODE=SANDBOX"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_ORDER_CHECKOUT_ENABLED=true"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_CHECKOUT_RETURN_URL=https://stage.synthetic.test/checkout/success"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_PAYMENT_RECEIPT_KMS_KEY=arn:aws:kms:eu-west-1:123456789012:key/44444444-4444-4444-4444-444444444444"),
      contains([for s in c.secrets : "${s.name}=${s.valueFrom}"], "PAYSTACK_SECRET_KEY=arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/commerce/PAYSTACK_SECRET_KEY"),
      contains([for s in c.secrets : s.name], "NIGSON_PAYMENT_RECEIPT_WRAPPED_KEY"),
      !contains([for e in c.environment : e.name], "PAYSTACK_SECRET_KEY"),
    ]) if c.name == "commerce"])
    error_message = "Checkout uses TEST/SANDBOX modes in stage and reads keys and account data from SSM."
  }
}
