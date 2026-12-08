cpu      = 256
memory   = 1024
use_spot = false

# Distributor applications: the form uploads one document, the CAC registration
# certificate, so exactly one required type. The recipient group labels the staff
# review queue in the application audit/notification. Unset, submissions return
# FEATURE_DISABLED.
settings = {
  NIGSON_DISTRIBUTOR_REQUIRED_DOCUMENT_TYPES = "CAC_CERTIFICATE"
  NIGSON_DISTRIBUTOR_RECIPIENT_GROUP         = "distributor-onboarding"
  # Quote requests (and contact leads) are routed to this staff group; unset, quote
  # submissions return FEATURE_DISABLED.
  NIGSON_LEAD_RECIPIENT_GROUP = "sales-triage"
}

# Provider secrets: SSM SecureString /nigson/prod/experience/<NAME>.
secret_names = []

# Hosts the site's published content links to (own domains, WhatsApp, Google Maps embed,
# social profiles via tinyurl, developer credit). Publishing a link elsewhere is refused.
content_allowed_hosts = ["nigson.com", "www.nigson.com", "wa.me", "www.google.com", "tinyurl.com", "techxplorers.in"]
