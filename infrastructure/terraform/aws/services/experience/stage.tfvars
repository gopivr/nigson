cpu    = 256
memory = 1024

settings = {}

# Provider secrets: SSM SecureString /nigson/stage/experience/<NAME>.
secret_names = []

# Hosts the site's published content links to (own domains, WhatsApp, Google Maps embed,
# social profiles via tinyurl, developer credit). Publishing a link elsewhere is refused.
content_allowed_hosts = ["nigson.com", "www.nigson.com", "wa.me", "www.google.com", "tinyurl.com", "techxplorers.in"]
