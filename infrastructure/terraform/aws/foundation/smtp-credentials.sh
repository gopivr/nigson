#!/usr/bin/env bash
# Creates an SES SMTP credential for USER_NAME and stores it in SSM (SecureString).
# Prints nothing secret. The SMTP password is the AWS SigV4 derivation of the secret key:
# base64(0x04 || HMAC chain "11111111", region, "ses", "aws4_request", "SendRawEmail").
set -euo pipefail
if aws ssm get-parameter --region "$REGION" --name "$PASSWORD_PARAMETER" --query Parameter.Name --output text >/dev/null 2>&1; then
  echo "SES SMTP credential already stored."
  exit 0
fi
# No stored password means no consumer: remove any half-created key before making one.
for key in $(aws iam list-access-keys --user-name "$USER_NAME" --query 'AccessKeyMetadata[].AccessKeyId' --output text); do
  aws iam delete-access-key --user-name "$USER_NAME" --access-key-id "$key"
done
read -r key_id secret < <(aws iam create-access-key --user-name "$USER_NAME" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text)
[[ -n "${key_id:-}" && -n "${secret:-}" ]] || { echo "Could not create the SES SMTP access key." >&2; exit 1; }
hmac() { printf '%s' "$2" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$1" -binary | od -An -v -tx1 | tr -d ' \n'; }
key=$(printf '%s' "AWS4$secret" | od -An -v -tx1 | tr -d ' \n')
for part in 11111111 "$REGION" ses aws4_request; do key=$(hmac "$key" "$part"); done
password=$({ printf '\004'; printf '%s' SendRawEmail | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$key" -binary; } | base64 -w0)
unset secret
printf '%s' "$key_id" | aws ssm put-parameter --region "$REGION" --name "$USERNAME_PARAMETER" --type SecureString --overwrite --value file:///dev/stdin >/dev/null
printf '%s' "$password" | aws ssm put-parameter --region "$REGION" --name "$PASSWORD_PARAMETER" --type SecureString --overwrite --value file:///dev/stdin >/dev/null
echo "SES SMTP credential stored."
