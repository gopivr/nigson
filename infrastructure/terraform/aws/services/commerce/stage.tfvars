# Sizing: Commerce hosts the BFF, so it gets the most CPU.
cpu    = 512
memory = 1024

# Reviewed feature/provider settings (plain values only). Providers, payment, checkout
# and fulfillment stay off until approvals and credentials exist
# (docs/RELEASE_CONFIGURATION.md). Example for Paystack TEST:
#   settings = {
#     NIGSON_PROVIDERS_ENABLED = "true"
#     PAYSTACK_MODE            = "TEST"
#     PAYSTACK_BASE_URL        = "https://api.paystack.co"
#   }
#   secret_names = ["PAYSTACK_SECRET_KEY"]
settings = {}

# Secrets are read from SSM SecureString /nigson/stage/commerce/<NAME>; create them first.
secret_names = []
