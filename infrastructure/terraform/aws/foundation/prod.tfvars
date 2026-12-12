environment = "prod"
# nigson.com's name servers stay at Squarespace. Prod is the delegated zone shop.nigson.com,
# like stage: add NS records named "shop" at Squarespace with this zone's name_servers output.
# stage.nigson.com stays delegated from Squarespace too.
domain_name          = "nigson.com"
zone_subdomain       = "shop"
vpc_cidr             = "10.41.0.0/16"
delegated_subdomains = []
# BP3: rewards (BP2), quotes and distributor applications (BP3).
product_phase = 3
# Keep data: deletion protection, final snapshots, retained buckets and images.
protect_data                   = true
database_instance_class        = "db.t4g.small"
database_backup_retention_days = 7
log_retention_days             = 30
nightly_shutdown               = false
# 1 GB NAT: all prod egress (provider APIs, Secrets Manager, SSM, ECR auth) goes through it.
nat_instance_type = "t4g.micro"
# Operator IPs allowed to reach identity-admin.shop.nigson.com (Keycloak admin console).
identity_admin_cidrs = ["71.199.160.104/32"]
# GuardDuty Malware Protection is SCP-denied in this account: scan with the ClamAV sidecar.
malware_scanner = "clamav"
# Email: prod runs in the same region as stage, which owns the one nigson.com SES identity.
# Prod looks it up; its DKIM CNAMEs are already published at Squarespace.
# If prod ever moves to another region, set true there and see docs/DEPLOYMENT.md.
manage_email_identity = false
# nigson.com's DNS stays at Squarespace (mail, site verification, SendGrid): no extra records.
dns_records = {}
