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
        email                = { from = "no-reply@synthetic.test", smtp_host = "email-smtp.eu-west-1.amazonaws.com", smtp_port = "587" }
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
        "identity/smtp_username", "identity/smtp_password", "commerce/session_wrapped_key", "commerce/payment_receipt_wrapped_key"] : name => "arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/${name}" }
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

run "keycloak_with_setup_containers" {
  command = plan
  assert {
    condition     = toset([for c in jsondecode(module.identity.task_definition_json) : c.name]) == toset(["database-setup", "bootstrap-admin", "keycloak", "realm-setup"])
    error_message = "Database setup, Keycloak and the realm sidecar."
  }
  assert {
    condition     = toset(one([for c in jsondecode(module.identity.task_definition_json) : [for d in c.dependsOn : "${d.containerName}:${d.condition}"] if c.name == "keycloak"])) == toset(["database-setup:SUCCESS", "bootstrap-admin:COMPLETE"])
    error_message = "Keycloak starts after the database setup succeeds and the bootstrap admin step completes."
  }
  assert {
    condition     = one([for c in jsondecode(module.identity.task_definition_json) : [for d in c.dependsOn : d.containerName] if c.name == "bootstrap-admin"]) == ["database-setup"]
    error_message = "The bootstrap admin is created only after the keycloak database exists."
  }
  assert {
    condition     = !anytrue([for s in one([for c in jsondecode(module.identity.task_definition_json) : c.secrets if c.name == "keycloak"]) : startswith(s.name, "KC_BOOTSTRAP_")])
    error_message = "The entrypoint refuses bootstrap credentials on start."
  }
  assert {
    condition     = one([for c in jsondecode(module.identity.task_definition_json) : c.command if c.name == "bootstrap-admin"]) == ["bootstrap-admin", "user"]
    error_message = "The bootstrap step runs the entrypoint's bootstrap-admin mode."
  }
  assert {
    condition     = !one([for c in jsondecode(module.identity.task_definition_json) : c.essential if c.name == "realm-setup"])
    error_message = "The realm sidecar is non-essential."
  }
  assert {
    condition     = tolist(module.identity.routes["11"].source_ips) == tolist(["198.51.100.10/32"]) && length(module.identity.routes["10"].source_ips) == 0
    error_message = "Only the NAT egress IP (and listed operators) reach identity-admin."
  }
}

run "identity_replaces_instead_of_overlapping" {
  command = plan
  assert {
    condition     = module.identity.deployment == { minimum_healthy_percent = 0, maximum_percent = 100 }
    error_message = "Keycloak deploys stop-then-start so two nodes never overlap."
  }
}

run "realm_sidecar_can_be_disabled" {
  command = plan
  variables {
    provision_realm = false
  }
  assert {
    condition     = toset([for c in jsondecode(module.identity.task_definition_json) : c.name]) == toset(["database-setup", "keycloak"])
    error_message = "Disabling the realm sidecar removes it."
  }
}

run "realm_setup_configures_ses_smtp_from_ssm" {
  command = plan
  variables {
    provision_realm = true
  }
  assert {
    condition = alltrue([for c in jsondecode(module.identity.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "SETUP_SMTP_HOST=email-smtp.eu-west-1.amazonaws.com"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "SETUP_SMTP_PORT=587"),
      contains([for e in c.environment : "${e.name}=${e.value}"], "SETUP_SMTP_FROM=no-reply@synthetic.test"),
      contains([for s in c.secrets : "${s.name}=${s.valueFrom}"], "SETUP_SMTP_PASSWORD=arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/identity/smtp_password"),
      !contains([for e in c.environment : e.name], "SETUP_SMTP_PASSWORD"),
    ]) if c.name == "realm-setup"])
    error_message = "The realm-setup sidecar gets the SES SMTP server, with the credential only as an SSM secret."
  }
}
