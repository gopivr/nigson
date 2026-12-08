# Offline plan with mocked providers: no AWS calls, synthetic identifiers only.
mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["eu-west-1a", "eu-west-1b", "eu-west-1c"] }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
  mock_data "aws_kms_public_key" {
    defaults = { public_key = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEsynthetic" }
  }
  mock_resource "aws_kms_key" {
    defaults = { arn = "arn:aws:kms:eu-west-1:123456789012:key/00000000-0000-0000-0000-000000000000" }
  }
  mock_data "aws_route53_zone" {
    defaults = { name = "stage.nigson.com", name_servers = ["ns-1.awsdns-00.org", "ns-2.awsdns-00.net"] }
  }
  mock_data "aws_sesv2_email_identity" {
    defaults = { dkim_signing_attributes = [{ tokens = ["dkimone", "dkimtwo", "dkimthree"] }] }
  }
  mock_resource "aws_sesv2_email_identity" {
    defaults = { dkim_signing_attributes = [{ tokens = ["dkimone", "dkimtwo", "dkimthree"] }] }
  }
  mock_resource "aws_db_instance" {
    defaults = { master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:eu-west-1:123456789012:secret:rds-synthetic", kms_key_id = "", secret_status = "active" }] }
  }
}
mock_provider "http" {
  mock_data "http" {
    defaults = { status_code = 200, response_body = "-----BEGIN CERTIFICATE-----\nsynthetic\n-----END CERTIFICATE-----\n" }
  }
}

variables {
  expected_account_id = "123456789012"
  region              = "eu-west-1"
  environment         = "stage"
}

run "minimal_cost_foundation" {
  command = plan

  assert {
    condition     = aws_db_instance.main.instance_class == "db.t4g.micro" && !aws_db_instance.main.multi_az && !aws_db_instance.main.publicly_accessible && aws_db_instance.main.storage_encrypted
    error_message = "One small, private, encrypted single-AZ database."
  }
  assert {
    condition     = aws_instance.nat.instance_type == "t4g.nano" && !aws_network_interface.nat.source_dest_check && length(terraform_data.nat_source_dest_check.triggers_replace) == 1 && aws_instance.nat.metadata_options[0].http_tokens == "required"
    error_message = "A NAT instance (not a NAT gateway) with IMDSv2."
  }
  assert {
    condition     = length(aws_subnet.private) == 2 && length(aws_subnet.public) == 2 && aws_vpc_endpoint.s3.vpc_endpoint_type == "Gateway"
    error_message = "Two AZs and the free S3 gateway endpoint."
  }
  assert {
    condition     = one(aws_ecs_cluster_capacity_providers.main.default_capacity_provider_strategy).capacity_provider == "FARGATE_SPOT"
    error_message = "Spot is the default capacity provider."
  }
  assert {
    condition     = !aws_lb.edge.internal && aws_lb_listener.https.default_action[0].type == "fixed-response" && aws_lb_listener_rule.deny_internal.priority == 1
    error_message = "Shared ALB denies unknown hosts and /internal by default."
  }
  assert {
    condition     = !contains(keys(aws_vpc_security_group_ingress_rule.workload_from_alb), "integration")
    error_message = "Integration must never be reachable from the ALB."
  }
  assert {
    condition     = toset(keys(aws_vpc_security_group_ingress_rule.identity_cluster)) == toset(["7800", "57800"]) && toset(keys(aws_vpc_security_group_egress_rule.identity_cluster)) == toset(["7800", "57800"])
    error_message = "Keycloak tasks must reach each other on the JGroups ports for rolling updates."
  }
  assert {
    condition     = toset(keys(aws_sqs_queue.consumer)) == toset(["commerce-domain", "experience-projections", "integration-work"])
    error_message = "BP1-BP4 consumer queues."
  }
  assert {
    condition     = alltrue([for parameter in aws_ssm_parameter.generated : parameter.type == "SecureString" && parameter.value_wo_version == 1])
    error_message = "Generated credentials are write-only SecureStrings."
  }
  assert {
    condition     = length(aws_scheduler_schedule.database) == 0
    error_message = "Nightly shutdown is off by default."
  }
}

run "nightly_shutdown" {
  command = plan
  variables {
    nightly_shutdown = true
  }
  assert {
    condition     = toset(keys(aws_scheduler_schedule.database)) == toset(["stop", "start"])
    error_message = "Nightly shutdown schedules RDS stop/start."
  }
}

run "prod_apex_zone_delegates_stage_and_scans_with_clamav" {
  command = plan
  variables {
    environment          = "prod"
    domain_name          = "nigson.com"
    malware_scanner      = "clamav"
    delegated_subdomains = ["stage"]
    dns_records = {
      mail = { name = "", type = "MX", records = ["10 mail.example.net."] }
      spf  = { name = "", type = "TXT", records = ["v=spf1 include:example.net ~all"] }
    }
  }
  assert {
    condition     = aws_route53_zone.environment.name == "nigson.com" && aws_route53_record.delegation["stage"].type == "NS" && aws_route53_record.delegation["stage"].name == "stage.nigson.com"
    error_message = "Prod owns the apex zone and delegates stage.<domain> to the stage zone."
  }
  assert {
    condition     = aws_route53_record.extra["mail"].name == "nigson.com" && aws_route53_record.extra["mail"].type == "MX"
    error_message = "Extra records are created at the apex."
  }
  assert {
    condition     = length(aws_route53_record.dkim) == 3 && aws_route53_record.dkim[0].name == "dkimone._domainkey.nigson.com" && length(aws_sesv2_email_identity.sender) == 0
    error_message = "Prod looks up the shared SES identity and publishes its DKIM records in the apex zone."
  }
  assert {
    condition     = contains(keys(aws_ecr_repository.service), "clamav") && length(aws_guardduty_malware_protection_plan.quarantine) == 0 && output.platform.malware_scanning && output.platform.malware_scanner == "clamav"
    error_message = "ClamAV gets an image repository and replaces GuardDuty."
  }
}

run "unscanned_uploads_are_stage_only" {
  command = plan
  variables {
    environment     = "prod"
    malware_scanner = "none"
  }
  expect_failures = [var.malware_scanner]
}

run "stage_owns_the_ses_identity_and_keycloak_may_reach_smtp" {
  command = plan
  variables {
    manage_email_identity = true
  }
  # The import block adopts an existing console-created identity.
  override_resource {
    target = aws_sesv2_email_identity.sender[0]
    values = { email_identity = "nigson.com" }
  }
  assert {
    condition     = aws_sesv2_email_identity.sender[0].email_identity == "nigson.com" && length(aws_route53_record.dkim) == 0
    error_message = "Stage creates the nigson.com identity; its zone (stage.nigson.com) cannot hold the DKIM records."
  }
  assert {
    condition     = aws_vpc_security_group_egress_rule.workload_mail["identity-587"].from_port == 587 && !contains(keys(aws_vpc_security_group_egress_rule.workload_mail), "identity-465")
    error_message = "Keycloak reaches SES SMTP submission on 587 only."
  }
  assert {
    condition     = strcontains(aws_iam_user_policy.smtp.policy, "ses:FromAddress") && strcontains(aws_iam_user_policy.smtp.policy, "no-reply@nigson.com")
    error_message = "The SMTP user may only send as the configured sender."
  }
  assert {
    condition     = toset(aws_sesv2_configuration_set.transactional.suppression_options[0].suppressed_reasons) == toset(["BOUNCE", "COMPLAINT"]) && aws_sesv2_configuration_set.transactional.delivery_options[0].tls_policy == "REQUIRE"
    error_message = "Order emails use a TLS-only configuration set that suppresses bounced and complaining addresses."
  }
}
