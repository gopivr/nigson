# Commerce hosts the BFF; on-demand capacity (no Spot interruptions) in prod.
cpu      = 512
memory   = 1024
use_spot = false

# Lets an ADMIN enable the NG market once tax (with approval reference), returns, an
# active retail book and NG delivery are complete (NIGSON_PROD_MARKET_ENABLEMENT).
market_enablement = true

# Paystack LIVE payments, checkout and PandaGo LIVE delivery quotes. Account data, keys
# and approvals are SSM parameters /nigson/prod/commerce/<NAME>; create every one
# before applying (docs/DEPLOYMENT.md "Production"), or the task will not start.
checkout_enabled = true
settings = {
  NIGSON_PRICING_DISTRIBUTOR_ENTITLEMENT = "BUSINESS_PURCHASING"
  # Customers may request a return up to 7 days after delivery (published Returns page).
  NIGSON_RETURN_WINDOW_DAYS = "7"
}
secret_names = [
  "PAYSTACK_SECRET_KEY",
  "NIGSON_PAYSTACK_INTEGRATION_ID",
  "NIGSON_ORDER_MERCHANT_ACCOUNT",
  "NIGSON_ORDER_STOCK_LOCATION_PRIORITY",
  "NIGSON_PRICING_PAYMENT_APPROVAL",
  "NIGSON_PRICING_CARRIER_APPROVAL",
  "NIGSON_PRICING_PROVIDER_APPROVAL_UNTIL",
  "NIGSON_FULFILLMENT_APPROVAL",
  "NIGSON_FULFILLMENT_APPROVAL_UNTIL",
  "NIGSON_CARRIER_ACCOUNT_FINGERPRINT",
]
