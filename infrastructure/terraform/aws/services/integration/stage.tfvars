cpu    = 256
memory = 1024

# PandaGo stage delivery quotes. Credentials and approvals are SSM parameters
# /nigson/stage/integration/<NAME> (create them before applying).
delivery_enabled = true
settings         = {}
secret_names = [
  "PANDAGO_PRIVATE_KEY",
  "PANDAGO_CLIENT_ID",
  "PANDAGO_KEY_ID",
  "PANDAGO_CLIENT_VENDOR_ID",
  "NIGSON_PANDAGO_APPROVAL",
  "NIGSON_PANDAGO_APPROVAL_UNTIL",
  "NIGSON_PANDAGO_SENDER_NOTES",
]
