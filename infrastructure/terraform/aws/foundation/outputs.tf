output "name_servers" {
  description = "Delegate the environment zone to these at the registrar."
  value       = aws_route53_zone.environment.name_servers
}

output "nat_egress_ip" {
  description = "Stable egress IP of every private task (give it to providers that allowlist IPs)."
  value       = aws_eip.nat_egress.public_ip
}

# Consumed by the service roots through terraform_remote_state.
output "platform" {
  value = {
    environment      = var.environment
    region           = var.region
    account_id       = var.expected_account_id
    product_phase    = var.product_phase
    zone_name        = local.zone_name
    zone_id          = aws_route53_zone.environment.zone_id
    hostnames        = local.hostnames
    log_retention    = var.log_retention_days
    vpc_id           = aws_vpc.main.id
    vpc_cidr         = var.vpc_cidr
    private_subnets  = [for subnet in aws_subnet.private : subnet.id]
    private_cidrs    = values(local.private_subnets)
    public_cidrs     = values(local.public_subnets)
    nat_egress_cidr  = "${aws_eip.nat_egress.public_ip}/32"
    cluster_name     = aws_ecs_cluster.main.name
    cluster_arn      = aws_ecs_cluster.main.arn
    namespace_id     = aws_service_discovery_private_dns_namespace.services.id
    namespace_name   = aws_service_discovery_private_dns_namespace.services.name
    https_listener   = aws_lb_listener.https.arn
    security_groups  = { for name, group in aws_security_group.workload : name => group.id }
    repositories     = { for name, repository in aws_ecr_repository.service : name => repository.repository_url }
    database_address = aws_db_instance.main.address
    database_master  = aws_db_instance.main.master_user_secret[0].secret_arn
    database_ca_pem  = trimspace(data.http.rds_ca.response_body)
    actor_key_arn    = aws_kms_key.actor.arn
    actor_public_key = data.aws_kms_public_key.actor.public_key
    session_key_arn  = aws_kms_key.session.arn
    topic_arn        = aws_sns_topic.domain.arn
    queues = { for name, queue in aws_sqs_queue.consumer : name => {
      url = queue.url, arn = queue.arn, dlq_url = aws_sqs_queue.dead[name].url, dlq_arn = aws_sqs_queue.dead[name].arn
    } }
    frontend_bucket = { name = aws_s3_bucket.frontend.id, arn = aws_s3_bucket.frontend.arn, regional_domain_name = aws_s3_bucket.frontend.bucket_regional_domain_name }
    buckets         = { for purpose, bucket in aws_s3_bucket.data : purpose => { name = bucket.id, arn = bucket.arn, regional_domain_name = bucket.bucket_regional_domain_name } }
    files_kms_key   = aws_kms_key.files.arn
    # malware_scanning is false only in stage without a scanner (uploads promoted unscanned).
    malware_scanning = var.malware_scanner != "none"
    malware_scanner  = var.malware_scanner
    secrets = merge(
      { for name, parameter in aws_ssm_parameter.generated : name => parameter.arn },
      { "identity/bootstrap_username" = aws_ssm_parameter.bootstrap_username.arn },
      { "commerce/session_wrapped_key" = "arn:aws:ssm:${var.region}:${var.expected_account_id}:parameter${terraform_data.session_wrapped_key.output.name}" },
      { "commerce/payment_receipt_wrapped_key" = "arn:aws:ssm:${var.region}:${var.expected_account_id}:parameter${terraform_data.payment_receipt_wrapped_key.output.name}" },
      { for name in ["username", "password"] : "identity/smtp_${name}" => "arn:aws:ssm:${var.region}:${var.expected_account_id}:parameter${terraform_data.smtp_credentials.output[name]}" }
    )
    # Keycloak verification email (Amazon SES SMTP, STARTTLS).
    # Order emails (ADR-038): SES API with the Integration task role, scoped to this identity and set.
    email = {
      from              = var.email_from, smtp_host = "email-smtp.${var.region}.amazonaws.com", smtp_port = "587"
      identity_arn      = "arn:aws:ses:${var.region}:${var.expected_account_id}:identity/${local.email_domain}"
      configuration_set = aws_sesv2_configuration_set.transactional.configuration_set_name
      configuration_arn = aws_sesv2_configuration_set.transactional.arn
    }
    session_key_revision     = local.session_key_revision
    payment_receipt_key      = aws_kms_key.payment_receipts.arn
    payment_receipt_revision = local.receipt_key_revision
    identity_admin_cidrs     = var.identity_admin_cidrs
    nightly_shutdown         = var.nightly_shutdown
    shutdown_cron            = var.shutdown_cron
    startup_cron             = var.startup_cron
  }
}
