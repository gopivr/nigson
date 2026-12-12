data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

locals {
  prefix          = "nigson-${var.environment}"
  zone_label      = var.zone_subdomain != null ? var.zone_subdomain : (var.environment == "prod" ? "" : var.environment)
  zone_name       = local.zone_label == "" ? var.domain_name : "${local.zone_label}.${var.domain_name}"
  azs             = slice(sort(data.aws_availability_zones.available.names), 0, 2)
  public_subnets  = { for index, az in local.azs : az => cidrsubnet(var.vpc_cidr, 8, index) }
  private_subnets = { for index, az in local.azs : az => cidrsubnet(var.vpc_cidr, 8, 16 + index) }
}

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.prefix }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = local.prefix }
}

# Public subnets hold only the ALB and the NAT instance.
resource "aws_subnet" "public" {
  for_each          = local.public_subnets
  vpc_id            = aws_vpc.main.id
  availability_zone = each.key
  cidr_block        = each.value
  tags              = { Name = "${local.prefix}-public-${each.key}", Tier = "public" }
}

# Tasks and RDS run here with no public IPs.
resource "aws_subnet" "private" {
  for_each          = local.private_subnets
  vpc_id            = aws_vpc.main.id
  availability_zone = each.key
  cidr_block        = each.value
  tags              = { Name = "${local.prefix}-private-${each.key}", Tier = "private" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
  tags = { Name = "${local.prefix}-public" }
}

resource "aws_route_table_association" "public" {
  for_each       = aws_subnet.public
  subnet_id      = each.value.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block           = "0.0.0.0/0"
    network_interface_id = aws_network_interface.nat.id
  }
  tags = { Name = "${local.prefix}-private" }
}

resource "aws_route_table_association" "private" {
  for_each       = aws_subnet.private
  subnet_id      = each.value.id
  route_table_id = aws_route_table.private.id
}

# Free gateway endpoint: ECR image layers and S3 traffic bypass the NAT instance.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.private.id]
}

# NAT instance instead of a NAT gateway (~$7/month instead of ~$35/month).
# It also gives every private task one stable egress IP for provider allowlists.
data "aws_ssm_parameter" "nat_ami" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_security_group" "nat" {
  name        = "${local.prefix}-nat"
  description = "NAT instance: forwards private subnet traffic to the internet"
  vpc_id      = aws_vpc.main.id
  ingress {
    description = "Traffic from private subnets"
    protocol    = "-1"
    from_port   = 0
    to_port     = 0
    cidr_blocks = values(local.private_subnets)
  }
  egress {
    description = "Internet egress"
    protocol    = "-1"
    from_port   = 0
    to_port     = 0
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# The interface and Elastic IP exist before the instance boots, so the setup script
# always has a stable public address (no mid-boot address swap).
resource "aws_network_interface" "nat" {
  subnet_id         = aws_subnet.public[local.azs[0]].id
  security_groups   = [aws_security_group.nat.id]
  source_dest_check = false
  tags              = { Name = "${local.prefix}-nat" }
}

# Named nat_egress (not nat): the earlier instance-attached address cannot be
# updated in place to an interface attachment, so it is replaced instead.
resource "aws_eip" "nat_egress" {
  domain            = "vpc"
  network_interface = aws_network_interface.nat.id
  tags              = { Name = "${local.prefix}-nat" }
}

resource "aws_instance" "nat" {
  ami           = data.aws_ssm_parameter.nat_ami.value
  instance_type = var.nat_instance_type
  # source_dest_check cannot be set here together with primary_network_interface;
  # it is set on the interface and enforced on the instance below.
  user_data_replace_on_change = true
  user_data = templatefile("${path.module}/nat-instance.sh.tftpl", {
    source_cidrs = join(" ", values(local.private_subnets))
  })
  primary_network_interface {
    network_interface_id = aws_network_interface.nat.id
  }
  metadata_options {
    http_tokens   = "required"
    http_endpoint = "enabled"
  }
  root_block_device {
    volume_type = "gp3"
    volume_size = 8
    encrypted   = true
  }
  lifecycle {
    # A newer AMI must not silently replace the NAT on unrelated applies, and the
    # provider's source_dest_check default must never switch forwarding back off.
    ignore_changes = [ami, source_dest_check]
  }
  tags       = { Name = "${local.prefix}-nat" }
  depends_on = [aws_eip.nat_egress]
}

# With source/destination checking on, AWS drops every forwarded packet. The
# interface is created with it off, but a launch has been seen to turn it back on
# for the instance, so it is switched off (idempotently) for each new instance.
resource "terraform_data" "nat_source_dest_check" {
  triggers_replace = [aws_instance.nat.id]
  provisioner "local-exec" {
    interpreter = ["/bin/bash", "-c"]
    environment = { INSTANCE = aws_instance.nat.id, REGION = var.region }
    command     = <<-EOT
      set -euo pipefail
      aws ec2 modify-instance-attribute --region "$REGION" --instance-id "$INSTANCE" --no-source-dest-check
      [[ "$(aws ec2 describe-instance-attribute --region "$REGION" --instance-id "$INSTANCE" --attribute sourceDestCheck --query SourceDestCheck.Value --output text)" == "False" ]]
    EOT
  }
}
