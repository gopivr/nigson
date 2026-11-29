terraform {
  required_version = "= 1.12.2"
  required_providers {
    aws = { source = "hashicorp/aws", version = "6.15.0" }
  }
  # bucket/key/region are supplied with -backend-config by the workflow.
  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.expected_account_id]
  default_tags {
    tags = { Application = "nigson", Environment = var.environment, ManagedBy = "terraform", Stack = "frontend", Service = "frontend" }
  }
}

# CloudFront certificates must live in us-east-1.
provider "aws" {
  alias               = "us_east_1"
  region              = "us-east-1"
  allowed_account_ids = [var.expected_account_id]
  default_tags {
    tags = { Application = "nigson", Environment = var.environment, ManagedBy = "terraform", Stack = "frontend", Service = "frontend" }
  }
}

data "terraform_remote_state" "foundation" {
  backend = "s3"
  config = {
    bucket = var.state_bucket
    key    = "nigson/${var.environment}/foundation.tfstate"
    region = var.region
  }
}
