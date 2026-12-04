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

run "experience_public_paths_fit_alb_limits" {
  command = plan
  assert {
    condition     = length(module.experience.routes) == 5 && alltrue([for r in values(module.experience.routes) : length(r.hosts) + length(r.paths) + length(r.methods) <= 5])
    error_message = "Experience paths are split into rules within ALB condition limits."
  }
}

run "experience_bp3_commerce_calls_use_the_workload_client" {
  command = plan
  assert {
    condition = alltrue([for c in jsondecode(module.experience.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_QUOTE_CATALOGUE_MODE=http"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_DISTRIBUTOR_COMMERCE_MODE=http"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_LEADS_TRUSTED_PROXY_CIDRS=10.40.0.0/24,10.40.1.0/24"),
      contains([for s in c.secrets : "${s.name}=${s.valueFrom}"], "NIGSON_LEADS_RATE_LIMIT_HMAC_KEY=arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/experience/leads_rate_limit_hmac_key"),
      contains([for s in c.secrets : "${s.name}=${s.valueFrom}"], "NIGSON_DISTRIBUTOR_WORKLOAD_CLIENT_SECRET=arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/clients/experience"),
    ]) if c.name == "experience"])
    error_message = "BP3 quote, distributor and lead settings are wired, with secrets from SSM."
  }
}

run "cms_publishes_to_ng_with_reviewed_link_hosts" {
  command = plan
  variables {
    content_allowed_hosts = ["wa.me", "stage.synthetic.test"]
  }
  assert {
    condition = alltrue([for c in jsondecode(module.experience.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_CONTENT_MARKET_CODES=NG"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_CONTENT_ALLOWED_HOSTS=stage.synthetic.test,wa.me"),
    ]) if c.name == "experience"])
    error_message = "CMS content publishes to NG and allows this site plus the reviewed hosts, without duplicates."
  }
}

run "documents_use_the_foundation_buckets_and_scanner" {
  command = plan
  assert {
    condition = alltrue([for c in jsondecode(module.experience.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_FILES_ENABLED=true"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_S3_QUARANTINE_BUCKET=nigson-stage-123456789012-quarantine"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_S3_PRIVATE_BUCKET=nigson-stage-123456789012-private-assets"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_S3_KMS_KEY=arn:aws:kms:eu-west-1:123456789012:key/33333333-3333-3333-3333-333333333333"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_FILES_SCAN_MODE=scan"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_FILES_SCAN_ENABLED=true"),
    ]) if c.name == "experience"])
    error_message = "Distributor proof and content uploads use the foundation buckets, KMS key and scanner."
  }
}

run "quote_requests_are_routed_to_staff_with_a_site_admin_link" {
  command = plan
  variables {
    settings = { NIGSON_LEAD_RECIPIENT_GROUP = "sales-triage" }
  }
  assert {
    condition = alltrue([for c in jsondecode(module.experience.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_LEAD_RECIPIENT_GROUP=sales-triage"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_LEAD_ADMIN_BASE_URL=https://stage.synthetic.test"),
    ]) if c.name == "experience"])
    error_message = "Quote requests need a staff recipient group and an https admin link on this site."
  }
}

run "contact_form_recaptcha_turns_on_with_its_ssm_secret" {
  command = plan
  variables {
    secret_names = ["NIGSON_LEADS_RECAPTCHA_SECRET"]
  }
  assert {
    condition = alltrue([for c in jsondecode(module.experience.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_LEADS_ANTISPAM_MODE=google-recaptcha-v3"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "NIGSON_LEADS_RECAPTCHA_HOSTNAMES=stage.synthetic.test"),
      contains([for s in c.secrets : "${s.name}=${s.valueFrom}"], "NIGSON_LEADS_RECAPTCHA_SECRET=arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/experience/NIGSON_LEADS_RECAPTCHA_SECRET"),
    ]) if c.name == "experience"])
    error_message = "With its SSM secret, the contact form verifies Google reCAPTCHA v3 for this site."
  }
}

run "contact_form_recaptcha_stays_off_without_its_secret" {
  command = plan
  assert {
    condition     = alltrue([for c in jsondecode(module.experience.task_definition_json) : !contains([for e in c.environment : e.name], "NIGSON_LEADS_ANTISPAM_MODE") if c.name == "experience"])
    error_message = "No secret, no reCAPTCHA mode: the service must not start a verifier without its key."
  }
}
