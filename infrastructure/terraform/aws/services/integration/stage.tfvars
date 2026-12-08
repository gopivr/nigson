cpu    = 256
memory = 1024

# PandaGo stage delivery quotes. Credentials and approvals are SSM parameters
# /nigson/stage/integration/<NAME> (create them before applying).
delivery_enabled = true

# Order confirmation and shipping emails from no-reply@nigson.com through SES (ADR-038).
# Customers receive them only once the SES account has production access.
order_email_enabled = true
# Google Geocoding fills in coordinates for addresses saved without them (PandaGo needs
# them). The API key is the SSM parameter GOOGLE_GEOCODING_API_KEY below.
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
