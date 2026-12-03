# Sizing: Commerce hosts the BFF, so it gets the most CPU.
cpu    = 512
memory = 1024

# Paystack TEST payments, checkout and PandaGo stage delivery quotes. Fixed values are
# in main.tf; account data, keys and approvals are SSM parameters
# /nigson/stage/commerce/<NAME> (create them before applying, see docs/DEPLOYMENT.md).
checkout_enabled = true
# Entitlement given to approved distributors and wholesalers (business pricing). Without it,
# approving them fails with FEATURE_DISABLED.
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
