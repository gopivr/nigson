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
  keycloak_user_id    = "3f2b8c1e-5d4a-4b6f-9e7d-0a1b2c3d4e5f"
  reason              = "Synthetic first administrator for the offline plan test"
}

run "grant_task_uses_the_commerce_runtime_role" {
  command = plan
  assert {
    condition     = output.issuer == "https://auth.stage.synthetic.test/realms/nigson-stage"
    error_message = "The issuer matches the one Commerce stores for parties."
  }
  assert {
    condition = alltrue([for c in jsondecode(output.task_definition_json) : alltrue([
      contains([for e in c.environment : "${e.name}=${e.value}"], "GRANT_DATABASE_USER=nigson_commerce_app"),
      contains([for s in c.secrets : "${s.name}=${s.valueFrom}"], "GRANT_DATABASE_PASSWORD=arn:aws:ssm:eu-west-1:123456789012:parameter/nigson/stage/commerce/app_password"),
      !contains([for e in c.environment : e.name], "GRANT_SUBJECT"),
      c.command == ["grant_first_admin.py"],
    ])])
    error_message = "The definition holds no person-specific input and reads the password from SSM."
  }
  assert {
    condition     = length(terraform_data.grant) == 1
    error_message = "Apply runs the grant."
  }
}

run "roles_must_include_admin" {
  command = plan
  variables {
    roles = ["FINANCE"]
  }
  expect_failures = [var.roles]
}

run "subject_must_be_a_keycloak_user_id" {
  command = plan
  variables {
    keycloak_user_id = "someone@example.com"
  }
  expect_failures = [var.keycloak_user_id]
}
