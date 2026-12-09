# Keycloak verification email through Amazon SES SMTP (STARTTLS on 587), and ADR-038 order
# emails sent by Integration through the SES API with its task role (no SMTP password).
locals {
  email_domain = split("@", var.email_from)[1]
  dkim_tokens = var.manage_email_identity ? aws_sesv2_email_identity.sender[0].dkim_signing_attributes[0].tokens : (
  data.aws_sesv2_email_identity.sender[0].dkim_signing_attributes[0].tokens)
  dkim_records = [for token in local.dkim_tokens : {
    name = "${token}._domainkey.${local.email_domain}", type = "CNAME", value = "${token}.dkim.amazonses.com"
  }]
  smtp_parameters = {
    username = "/nigson/${var.environment}/identity/smtp_username"
    password = "/nigson/${var.environment}/identity/smtp_password"
  }
}

# One SES identity for the sender domain per region (stage and prod each own one).
resource "aws_sesv2_email_identity" "sender" {
  count          = var.manage_email_identity ? 1 : 0
  email_identity = local.email_domain
  dkim_signing_attributes { next_signing_key_length = "RSA_2048_BIT" }
}

# Adopt an identity created earlier in the SES console instead of failing with
# AlreadyExists; keeping it keeps its DKIM tokens and the DNS already published.
# A no-op once the identity is in state.
import {
  for_each = var.manage_email_identity ? toset([local.email_domain]) : toset([])
  to       = aws_sesv2_email_identity.sender[0]
  id       = each.value
}

data "aws_sesv2_email_identity" "sender" {
  count          = var.manage_email_identity ? 0 : 1
  email_identity = local.email_domain
}

# Easy DKIM records, when this environment's zone is the sender domain (prod apex).
resource "aws_route53_record" "dkim" {
  count   = local.email_domain == local.zone_name ? 3 : 0
  zone_id = aws_route53_zone.environment.zone_id
  name    = local.dkim_records[count.index].name
  type    = "CNAME"
  ttl     = 1800
  records = [local.dkim_records[count.index].value]
}

# Sending-only identity for Keycloak: may send solely as email_from.
resource "aws_iam_user" "smtp" {
  name          = "${local.prefix}-ses-smtp"
  force_destroy = true
}

resource "aws_iam_user_policy" "smtp" {
  user = aws_iam_user.smtp.name
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Action = ["ses:SendRawEmail"], Resource = "*"
    Condition = { StringEquals = { "ses:FromAddress" = var.email_from } }
  }] })
}

# The access key and its derived SMTP password are created by the AWS CLI and written
# straight to SSM, so neither exists in Terraform state or plans. Written once; delete
# the password parameter and re-apply to rotate (older keys of this user are removed).
resource "terraform_data" "smtp_credentials" {
  input            = { username = local.smtp_parameters.username, password = local.smtp_parameters.password, region = var.region }
  triggers_replace = [aws_iam_user.smtp.unique_id]
  provisioner "local-exec" {
    interpreter = ["/bin/bash", "-c"]
    environment = {
      USER_NAME          = aws_iam_user.smtp.name, REGION = var.region
      USERNAME_PARAMETER = local.smtp_parameters.username, PASSWORD_PARAMETER = local.smtp_parameters.password
    }
    command = file("${path.module}/smtp-credentials.sh")
  }
  provisioner "local-exec" {
    when        = destroy
    interpreter = ["/bin/bash", "-c"]
    environment = { USERNAME_PARAMETER = self.input.username, PASSWORD_PARAMETER = self.input.password, REGION = self.input.region }
    command     = "aws ssm delete-parameters --region \"$REGION\" --names \"$USERNAME_PARAMETER\" \"$PASSWORD_PARAMETER\" >/dev/null || true"
  }
  depends_on = [aws_iam_user_policy.smtp]
}

# ADR-038 transactional order email: TLS required, reputation metrics on, and addresses that
# hard-bounce or complain are suppressed by SES before any further send.
resource "aws_sesv2_configuration_set" "transactional" {
  configuration_set_name = "${local.prefix}-transactional"
  delivery_options { tls_policy = "REQUIRE" }
  reputation_options { reputation_metrics_enabled = true }
  sending_options { sending_enabled = true }
  suppression_options { suppressed_reasons = ["BOUNCE", "COMPLAINT"] }
}

output "email_dkim_records" {
  description = "Easy DKIM CNAMEs for the sender domain (add them at the registrar while its DNS is not in Route53)."
  value       = local.dkim_records
}
