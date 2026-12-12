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
# Email: prod runs in the same region as stage, which owns the one nigson.com SES identity.
# Prod looks it up and publishes its DKIM records in this zone (shared by both).
# If prod ever moves to another region, set true there and see docs/DEPLOYMENT.md.
manage_email_identity = false
# Records copied from Squarespace DNS before moving nigson.com to Route53. Not copied, because
# Terraform owns them: the apex A (now the prod frontend), www (frontend redirect), the stage NS
# delegation (delegated_subdomains) and the three amazonses.com DKIM CNAMEs (email.tf).
# TXT strings over 255 characters are split into quoted chunks with \"\".
dns_records = {
  google_mx = { name = "", type = "MX", ttl = 3600, records = [
    "1 aspmx.l.google.com.", "5 alt1.aspmx.l.google.com.", "5 alt2.aspmx.l.google.com.",
    "10 alt3.aspmx.l.google.com.", "10 alt4.aspmx.l.google.com.",
  ] }
  spf          = { name = "", type = "TXT", ttl = 3600, records = ["v=spf1 include:_spf.google.com ~all"] }
  dmarc        = { name = "_dmarc", type = "TXT", ttl = 3600, records = ["v=DMARC1; p=none;"] }
  google_dkim  = { name = "google._domainkey", type = "TXT", ttl = 3600, records = ["v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsKR+Sr/EgdwOavMRmeBcOMfgoxl1L+bDoTxg9SOy35Mh3wNqqzZZEhwxJzLvpS5ZOFYY/5L32QBXURKS0+nB4CF9aJGLvZ891LEqKkeko3p/tdmtKj59Wc800GKHEfdqHQ4ACTUTZDag7/dg50hVVHe4US4KP/rMlCvhAp+I4Tmd5n65BqGY1VLMt3JOdMlb2\"\"xGZu3GfQJ1meH8uyC25Dd2EXdd6zC+EgphvgzHhAzhQAGZVMSIsPE+ff8QPz2PamQQNspdLRzDBVOxFwNW9Op5bbJhBHy13wwVyRs7cysaENxmM43aCP0ACXehHsHwYSw0lSZ2iqgmpIVyk01mP5wIDAQAB"] }
  mail_dkim    = { name = "mail._domainkey", type = "TXT", ttl = 3600, records = ["k=rsa;p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDeMVIzrCa3T14JsNY0IRv5/2V1/v2itlviLQBwXsa7shBD6TrBkswsFUToPyMRWC9tbR/5ey0nRBH0ZVxp+lsmTxid2Y2z+FApQ6ra2VsXfbJP3HE6wAO0YTVEJt1TmeczhEd2Jiz/fcabIISgXEdSpTYJhb0ct0VJRxcg4c8c7wIDAQAB"] }
  google_site  = { name = "hjaagiensqdd", type = "CNAME", ttl = 3600, records = ["gv-hsju4dcoget737.dv.googlehosted.com"] }
  sendgrid_em  = { name = "em4680", type = "CNAME", ttl = 3600, records = ["u25715724.wl225.sendgrid.net"] }
  sendgrid_s1  = { name = "s1._domainkey", type = "CNAME", ttl = 3600, records = ["s1.domainkey.u25715724.wl225.sendgrid.net"] }
  sendgrid_s2  = { name = "s2._domainkey", type = "CNAME", ttl = 3600, records = ["s2.domainkey.u25715724.wl225.sendgrid.net"] }
}
