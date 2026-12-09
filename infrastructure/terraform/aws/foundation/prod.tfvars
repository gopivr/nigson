environment = "prod"
# Prod owns the apex zone nigson.com (move the domain's name servers to the zone's
# name_servers output); stage.nigson.com stays delegated to the stage zone.
domain_name          = "nigson.com"
vpc_cidr             = "10.41.0.0/16"
delegated_subdomains = ["stage"]
# BP3: rewards (BP2), quotes and distributor applications (BP3).
product_phase = 3
# Keep data: deletion protection, final snapshots, retained buckets and images.
protect_data                   = true
database_instance_class        = "db.t4g.small"
database_backup_retention_days = 7
log_retention_days             = 30
nightly_shutdown               = false
# Operator IPs allowed to reach identity-admin.nigson.com (Keycloak admin console).
identity_admin_cidrs = ["71.199.160.104/32"]
# GuardDuty Malware Protection is SCP-denied in this account: scan with the ClamAV sidecar.
malware_scanner = "clamav"
# Email: SES identities are per region and prod runs in a different region from stage,
# so prod owns its own nigson.com identity and publishes its DKIM records in this zone.
# Stage's identity has different DKIM tokens: copy its three CNAMEs (stage foundation
# output email_dkim_records) into dns_records below, or stage email stops verifying.
manage_email_identity = true
# Records copied from the previous DNS provider (mail, verification). Example:
# dns_records = {
#   mail = { name = "", type = "MX", records = ["10 mx.example.net."] }
#   spf  = { name = "", type = "TXT", records = ["v=spf1 include:example.net ~all"] }
# }
dns_records = {}
