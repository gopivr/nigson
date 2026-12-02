environment = "stage"
domain_name = "nigson.com"
# BP3: rewards (BP2), quotes and distributor applications (BP3).
product_phase = 3
# Overnight RDS stop (services follow the same flag). Saves roughly $8-12/month.
nightly_shutdown = false
# Operator IPs allowed to reach identity-admin.<zone> (Keycloak admin console).
identity_admin_cidrs = ["71.199.160.104/32"]
# The organization SCP denies guardduty:CreateMalwareProtectionPlan in this account, and
# stage skips the ClamAV sidecar to stay within budget: uploads are promoted unscanned.
malware_scanner = "none"
# Keycloak verification email from no-reply@nigson.com via Amazon SES. Stage owns the
# account's SES identity for nigson.com; prod looks it up and publishes its DKIM records.
manage_email_identity = true
