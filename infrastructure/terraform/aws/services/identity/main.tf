# Keycloak, plus the two setup steps that used to be CI scripts:
#  - database-setup (init): owner schemas/roles and the keycloak database, idempotent;
#    Keycloak starts only after it exits 0.
#  - realm-setup (sidecar): applies the realm/client policy through the private admin
#    host once Keycloak is healthy. Its failure is visible in logs; Keycloak keeps running.
locals {
  p                = data.terraform_remote_state.foundation.outputs.platform
  realm            = "nigson-${local.p.environment}"
  master           = local.p.database_master
  owners           = ["commerce", "experience", "integration"]
  operations_image = "${local.p.repositories.operations}@${data.aws_ecr_image.operations.image_digest}"

  database_setup = {
    kind    = "init"
    image   = local.operations_image
    command = ["bootstrap_runtime.py"]
    environment = {
      APP_ENV                      = local.p.environment
      SETUP_MODE                   = "database"
      SETUP_DATABASE_HOST          = local.p.database_address
      SETUP_IDENTITY_DATABASE_HOST = local.p.database_address
      SETUP_OWNERS                 = jsonencode(local.owners)
      SETUP_DB_CA_PEM              = local.p.database_ca_pem
    }
    secrets = merge(
      {
        SETUP_DATABASE_ADMIN_USER     = "${local.master}:username::"
        SETUP_DATABASE_ADMIN_PASSWORD = "${local.master}:password::"
        SETUP_IDENTITY_ADMIN_USER     = "${local.master}:username::"
        SETUP_IDENTITY_ADMIN_PASSWORD = "${local.master}:password::"
        SETUP_IDENTITY_OWNER_PASSWORD = local.p.secrets["identity/database_password"]
      },
      merge([for owner in local.owners : {
        "SETUP_${upper(owner)}_MIGRATOR_PASSWORD" = local.p.secrets["${owner}/migration_password"]
        "SETUP_${upper(owner)}_APP_PASSWORD"      = local.p.secrets["${owner}/app_password"]
      }]...)
    )
  }

  realm_setup = {
    kind    = "sidecar"
    image   = local.operations_image
    command = ["bootstrap_runtime.py"]
    environment = {
      APP_ENV                       = local.p.environment
      SETUP_MODE                    = "realm"
      SETUP_ADMIN_ORIGIN            = "https://${local.p.hostnames.identity_admin}"
      SETUP_REALM_NAME              = local.realm
      SETUP_CALLBACK_URL            = "https://${local.p.zone_name}/bff/callback"
      SETUP_PRODUCT_PHASE           = tostring(local.p.product_phase)
      SETUP_POLICY_REVISION         = var.policy_revision
      SETUP_AUDIT_RETENTION_SECONDS = tostring(local.p.log_retention * 86400)
      SETUP_WAIT_SECONDS            = "900"
      # Verification email (realm SMTP server); see the foundation's email.tf.
      SETUP_SMTP_HOST      = local.p.email.smtp_host
      SETUP_SMTP_PORT      = local.p.email.smtp_port
      SETUP_SMTP_FROM      = local.p.email.from
      SETUP_SMTP_FROM_NAME = "Nigson"
    }
    secrets = {
      SETUP_BOOTSTRAP_USER     = local.p.secrets["identity/bootstrap_username"]
      SETUP_BOOTSTRAP_PASSWORD = local.p.secrets["identity/bootstrap_password"]
      SETUP_CLIENT_BFF         = local.p.secrets["clients/bff"]
      SETUP_CLIENT_COMMERCE    = local.p.secrets["clients/commerce"]
      SETUP_CLIENT_EXPERIENCE  = local.p.secrets["clients/experience"]
      SETUP_CLIENT_INTEGRATION = local.p.secrets["clients/integration"]
      SETUP_SMTP_USER          = local.p.secrets["identity/smtp_username"]
      SETUP_SMTP_PASSWORD      = local.p.secrets["identity/smtp_password"]
    }
  }

  keycloak = {
    kind         = "main"
    image        = "${local.p.repositories.identity}@${data.aws_ecr_image.keycloak.image_digest}"
    user         = "1000:0"
    stop_timeout = 30
    mounts       = { "/opt/keycloak/data" = "identity-data", "/tmp" = "identity-tmp" }
    environment = merge(var.settings, {
      APP_ENV                         = local.p.environment
      NIGSON_IDENTITY_TLS_MODE        = "generated"
      KC_HOSTNAME                     = "https://${local.p.hostnames.auth}"
      KC_HOSTNAME_ADMIN               = "https://${local.p.hostnames.identity_admin}"
      KC_DB_URL                       = "jdbc:postgresql://${local.p.database_address}:5432/keycloak"
      KC_DB_USERNAME                  = "nigson_identity"
      KC_PROXY_TRUSTED_ADDRESSES      = join(",", local.p.public_cidrs)
      NIGSON_IDENTITY_POLICY_REVISION = var.policy_revision
      NIGSON_IDENTITY_DB_CA_PEM       = local.p.database_ca_pem
    })
    secrets = {
      KC_DB_PASSWORD = local.p.secrets["identity/database_password"]
    }
  }

  # The entrypoint refuses bootstrap credentials on `start`; the temporary admin is
  # created by a separate `bootstrap-admin user` run of the same image, after the
  # database exists. Keycloak waits for it to finish, not to succeed: on later task
  # starts the admin already exists, and a genuine first-run failure surfaces in the
  # realm-setup login instead.
  bootstrap_admin = merge(local.keycloak, {
    kind           = "init"
    command        = ["bootstrap-admin", "user"]
    start_after    = ["database-setup"]
    main_waits_for = "COMPLETE"
    secrets = merge(local.keycloak.secrets, {
      KC_BOOTSTRAP_ADMIN_USERNAME = local.p.secrets["identity/bootstrap_username"]
      KC_BOOTSTRAP_ADMIN_PASSWORD = local.p.secrets["identity/bootstrap_password"]
    })
  })
}

data "aws_ecr_image" "keycloak" {
  repository_name = "nigson/${local.p.environment}/identity"
  image_tag       = var.image_tag
}

data "aws_ecr_image" "operations" {
  repository_name = "nigson/${local.p.environment}/operations"
  image_tag       = var.image_tag
}

module "identity" {
  source      = "../../modules/fargate-service"
  name        = "identity"
  platform    = local.p
  port        = 8443
  extra_ports = [9000, 7800, 57800]
  # One Keycloak replica: stop the old task first so two versions never have to form
  # a cluster mid-deploy. Sign-in is unavailable for a few minutes per identity deploy.
  replace_before_start = true
  cpu                  = var.cpu
  memory               = var.memory
  desired_count        = var.desired_count
  use_spot             = var.use_spot
  volumes              = ["identity-data", "identity-tmp", "tmp"]
  target_protocol      = "HTTPS"
  health_check         = { path = "/health/ready", port = "9000", protocol = "HTTPS" }
  health_grace_seconds = 600
  containers = merge(
    { database-setup = local.database_setup, keycloak = local.keycloak },
    var.provision_realm ? { bootstrap-admin = local.bootstrap_admin } : {},
    var.provision_realm ? { realm-setup = local.realm_setup } : {}
  )
  routes = [
    # Public OIDC surface only; the master realm and admin console are not routed on auth.
    { priority = 10, hosts = [local.p.hostnames.auth], paths = ["/realms/${local.realm}/*", "/resources/*", "/.well-known/openid-configuration"] },
    # Admin host: only from inside the VPC (NAT egress IP) and listed operator CIDRs.
    { priority = 11, hosts = [local.p.hostnames.identity_admin], source_ips = concat([local.p.nat_egress_cidr], local.p.identity_admin_cidrs) },
  ]
}

output "issuer" { value = "https://${local.p.hostnames.auth}/realms/${local.realm}" }
