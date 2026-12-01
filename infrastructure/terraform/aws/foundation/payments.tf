# Paystack payment receipts: Commerce encrypts stored webhook payloads with a data key
# that exists only wrapped by this KMS key (encryption context purpose/revision), like
# the BFF session key. Created everywhere; Commerce uses it only when payments are on.
locals {
  receipt_key_revision  = "runtime-v1"
  receipt_key_parameter = "/nigson/${var.environment}/commerce/payment_receipt_wrapped_key"
}

resource "aws_kms_key" "payment_receipts" {
  description             = "Nigson ${var.environment} payment receipt key wrapping"
  enable_key_rotation     = true
  deletion_window_in_days = 7
}

resource "terraform_data" "payment_receipt_wrapped_key" {
  input            = { name = local.receipt_key_parameter, region = var.region }
  triggers_replace = [aws_kms_key.payment_receipts.arn, local.receipt_key_revision]
  provisioner "local-exec" {
    interpreter = ["/bin/bash", "-c"]
    environment = {
      NAME     = local.receipt_key_parameter, KEY = aws_kms_key.payment_receipts.arn
      REVISION = local.receipt_key_revision, REGION = var.region
    }
    command = <<-EOT
      set -euo pipefail
      if aws ssm get-parameter --region "$REGION" --name "$NAME" --query Parameter.Name --output text >/dev/null 2>&1; then exit 0; fi
      blob=$(aws kms generate-data-key-without-plaintext --region "$REGION" --key-id "$KEY" --key-spec AES_256 \
        --encryption-context "purpose=nigson-commerce-payment-receipts,revision=$REVISION" --query CiphertextBlob --output text)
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
