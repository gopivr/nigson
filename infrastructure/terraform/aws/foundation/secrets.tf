# Generated credentials go to SSM SecureString (free tier, AWS-managed key) as
# write-only values: they are generated per apply but never stored in state or plans.
# They are written once (version 1). Rotation is an operator procedure, because the
# database setup verifies existing role passwords instead of silently replacing them.
locals {
  owners = ["commerce", "experience", "integration"]
  generated_secrets = merge(
    merge([for owner in local.owners : {
      "${owner}/migration_password" = owner
      "${owner}/app_password"       = owner
    }]...),
    {
      "identity/database_password"  = "identity"
      "identity/bootstrap_password" = "identity"
      "clients/bff"                 = "identity"
      "clients/commerce"            = "identity"
      "clients/experience"          = "identity"
      "clients/integration"         = "identity"
      # Experience lead rate-limit HMAC key: base64 text of 48 bytes (64 alphanumerics).
      "experience/leads_rate_limit_hmac_key" = "experience"
    }
  )
  generated_lengths = { "experience/leads_rate_limit_hmac_key" = 64 }
}

ephemeral "random_password" "generated" {
  for_each = local.generated_secrets
  length   = lookup(local.generated_lengths, each.key, 40)
  special  = false
}

resource "aws_ssm_parameter" "generated" {
  for_each         = local.generated_secrets
  name             = "/nigson/${var.environment}/${each.key}"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.generated[each.key].result
  value_wo_version = 1
  tags             = { Owner = each.value }
}

# Not a secret: the Keycloak temporary bootstrap admin name.
resource "aws_ssm_parameter" "bootstrap_username" {
  name  = "/nigson/${var.environment}/identity/bootstrap_username"
  type  = "String"
  value = "nigson-bootstrap"
}

# The BFF session data key is created inside KMS and only its wrapped ciphertext is
# stored (no plaintext ever exists outside KMS). Terraform has no resource for
# GenerateDataKeyWithoutPlaintext, so this runs once through the AWS CLI.
locals {
  session_key_revision  = "runtime-v1"
  session_key_parameter = "/nigson/${var.environment}/commerce/session_wrapped_key"
}

resource "terraform_data" "session_wrapped_key" {
  input            = { name = local.session_key_parameter, region = var.region }
  triggers_replace = [aws_kms_key.session.arn, local.session_key_revision]
  provisioner "local-exec" {
    interpreter = ["/bin/bash", "-c"]
    environment = {
      NAME     = local.session_key_parameter, KEY = aws_kms_key.session.arn
      REVISION = local.session_key_revision, REGION = var.region
    }
    command = <<-EOT
      set -euo pipefail
      if aws ssm get-parameter --region "$REGION" --name "$NAME" --query Parameter.Name --output text >/dev/null 2>&1; then exit 0; fi
      blob=$(aws kms generate-data-key-without-plaintext --region "$REGION" --key-id "$KEY" --key-spec AES_256 \
        --encryption-context "purpose=nigson-commerce-session,revision=$REVISION" --query CiphertextBlob --output text)
      # No --overwrite: a concurrent run fails instead of replacing an existing key.
      aws ssm put-parameter --region "$REGION" --name "$NAME" --type SecureString --value "$blob" >/dev/null
    EOT
  }
  provisioner "local-exec" {
    when        = destroy
    interpreter = ["/bin/bash", "-c"]
    environment = { NAME = self.input.name, REGION = self.input.region }
    command     = "aws ssm delete-parameter --region \"$REGION\" --name \"$NAME\" || true"
  }
}
