# 1 vCPU / 3 GB: the ClamAV sidecar (clamd) keeps about 1.5 GB of signatures in memory.
cpu      = 1024
memory   = 3072
use_spot = false

# PandaGo LIVE delivery quotes. Credentials and approvals are SSM parameters
# /nigson/prod/integration/<NAME> (create them before applying).
delivery_enabled = true

# Order confirmation and shipping emails from no-reply@nigson.com through SES (ADR-038).
# Customers receive them only once the SES account has production access.
order_email_enabled = true
settings = {
  NIGSON_GEOCODING_PROVIDER = "GOOGLE"
}
secret_names = [
  "PANDAGO_PRIVATE_KEY",
  "PANDAGO_CLIENT_ID",
  "PANDAGO_KEY_ID",
  "PANDAGO_CLIENT_VENDOR_ID",
  "NIGSON_PANDAGO_APPROVAL",
  "NIGSON_PANDAGO_APPROVAL_UNTIL",
  "NIGSON_PANDAGO_SENDER_NOTES",
  "GOOGLE_GEOCODING_API_KEY",
]
