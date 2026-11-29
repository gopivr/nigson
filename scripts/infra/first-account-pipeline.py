#!/usr/bin/env python3
"""First-account staging CI: durable bootstrap, read-only platform plan, or foundation apply."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("first_account_inputs", ROOT / "scripts/infra/prepare-first-account.py")
inputs_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inputs_module)


# Only emit fixed diagnostic labels and Terraform source locations. Provider
# messages and plan/state JSON may contain credentials, even on failed commands.
TERRAFORM_ERROR_LABELS = (
    "Invalid function argument", "Unsupported attribute", "Invalid index",
    "Invalid value for input variable", "Invalid reference", "Invalid resource type",
    "Missing required argument", "Unsupported argument", "Invalid count argument",
    "Invalid for_each argument", "Error acquiring the state lock",
    "Required plugins are not installed", "Inconsistent dependency lock file",
    "Saved plan is stale", "Saved plan does not match the given state",
    "No valid credential sources found", "Invalid provider configuration",
    "ResourceAlreadyExistsException", "AccessDeniedException", "AccessDenied",
    "InvalidParameterException", "InvalidParameter", "ValidationException",
    "InvalidParameterValue", "ResourceNotFoundException", "ThrottlingException",
    "DependencyViolation", "InvalidPermission.Duplicate", "InvalidPermission.NotFound",
    "ClientException", "ServerException", "InvalidClientTokenId", "ExpiredToken",
    "UnrecognizedClientException", "UnauthorizedOperation", "RequestExpired",
    "Provider produced inconsistent final plan", "Provider produced inconsistent result after apply",
    "Provider returned invalid result object after apply", "Plugin did not respond",
    "Plugin error", "Request cancelled", "Failed to save state", "Error saving state",
    "Failed to persist state to backend", "Failed to upload state", "Failed to unlock state",
    "Error releasing the state lock", "Cannot apply incomplete plan",
    "Inconsistent final plan", "Instance cannot be destroyed", "Resource instance managed by newer provider version",
    "timeout while waiting for state", "context deadline exceeded", "connection reset by peer",
    "no such host", "TLS handshake timeout", "i/o timeout",
    "RegisterTaskDefinition", "DeregisterTaskDefinition", "CreateService", "PutRolePolicy",
    "AttachRolePolicy", "PassRole", "CreateTags", "TagResource", "PutObject", "GetObject",

)


def terraform_failure(args, result):
    operation = next((arg for arg in args[1:] if arg in {
        "init", "plan", "apply", "show", "output", "validate", "import"}), "command")
    # Apply's JSON event stream provides diagnostic locations even when the
    # terminal renderer would wrap or omit them. Never emit @message/detail.
    diagnostics = []
    for stream in (result.stderr or "", result.stdout or ""):
        for line in stream.splitlines():
            try:
                event = json.loads(line)
            except (ValueError, TypeError):
                continue
            if isinstance(event, dict) and event.get("type") == "diagnostic":
                diagnostic = event.get("diagnostic")
                if isinstance(diagnostic, dict) and diagnostic.get("severity") == "error":
                    diagnostics.append(diagnostic)
    structured = []
    for diagnostic in diagnostics:
        location = diagnostic.get("range") or {}
        filename = location.get("filename", "")
        line = (location.get("start") or {}).get("line")
        if (isinstance(filename, str) and re.fullmatch(r"(?:\.\./)*[A-Za-z0-9_/-]+\.tf", filename)
                and type(line) is int and 0 < line < 1000000):
            structured.append(f"{filename}:{line}")
    searchable = "\n".join(str(d.get(key, "")) for d in diagnostics for key in ("summary", "detail"))
    output = re.sub(r"\x1b\[[0-9;]*m", "", (result.stderr or "") + "\n" + (result.stdout or "") + "\n" + searchable)
    # Terraform's provider consistency diagnostic often has no source range.
    # Extract only allowlisted ECS addresses and schema field names, never the
    # old/new JSON values that follow the attribute path.
    task_address = (
        r'(?:aws_ecs_task_definition\.setup\["(?:database|realm)"\]|'
        r'module\.identity\.aws_ecs_task_definition\.(?:identity|bootstrap)\[0\]|'
        r'module\.(?:compute\.aws_ecs_task_definition\.service|migrations\[0\]\.aws_ecs_task_definition\.migration)\["(?:commerce|experience|integration|ai)"\])')
    if "Provider produced inconsistent" in output or "Provider returned invalid result" in output:
        # Parse JSON diagnostic.detail directly: JSON-encoded stdout escapes quotes.
        diagnostic_text = searchable if diagnostics else output
        structured.extend("resource: " + match for match in re.findall(task_address, diagnostic_text))
        fields = {"container_definitions", "volume", "tags", "tags_all", "arn", "revision",
                  "enable_fault_injection", "runtime_platform", "execution_role_arn", "task_role_arn",
                  "family", "cpu", "memory", "network_mode", "skip_destroy", "region"}
        for field in sorted(fields):
            if re.search(r"(?:invalid new value for|attribute)\s+\." + re.escape(field) + r"(?=[:.\[\s])", diagnostic_text):
                structured.append("attribute: " + field)
        for phrase in ("inconsistent values for sensitive attribute", "was null, but now",
                       "was known, but now unknown", "does not correlate with any element in actual"):
            if phrase in diagnostic_text:
                structured.append(phrase)
    labels = [label for label in TERRAFORM_ERROR_LABELS
              if re.search(r"(?<![A-Za-z0-9_])" + re.escape(label) + r"(?![A-Za-z0-9_])", output)]
    # Restrict paths to repository Terraform sources; omit code and values below them.
    locations = re.findall(r"\bon ((?:\.\./)*[A-Za-z0-9_/-]+\.tf) line ([0-9]+)", output)
    details = list(dict.fromkeys(labels + structured + [f"{path}:{line}" for path, line in locations]))[:20]
    summary = "; ".join(details) if details else "No recognized safe diagnostic; raw output withheld"
    return f"Terraform {operation} failed (exit {result.returncode}): {summary}"


class Commands:
    def call(self, args, capture=False):
        result = subprocess.run(args, text=True, stdout=subprocess.PIPE if capture else None,
                                stderr=subprocess.PIPE if capture else None, check=False)
        if result.returncode:
            if capture and Path(args[0]).name == "terraform":
                raise RuntimeError(terraform_failure(args, result))
            raise RuntimeError("Command failed: " + args[0] + "; see the preceding tool output")
        return result.stdout if capture else None

    def aws(self, *args, missing=False):
        result = subprocess.run(["aws", *args, "--output", "json", "--no-cli-pager"],
                                text=True, capture_output=True, check=False)
        if result.returncode:
            match = re.search(r"An error occurred \(([A-Za-z0-9]+)\)", result.stderr)
            code = match.group(1) if match else "REQUEST_FAILED"
            if missing and code in {"404", "NoSuchBucket", "NoSuchKey", "NotFound"}:
                return None
            # Never treat forbidden, expired credentials or a network failure as absence.
            raise RuntimeError("AWS " + args[0] + "/" + args[1] + " failed: " + code)
        return json.loads(result.stdout) if result.stdout.strip() else {}


def foundation_plan(plan):
    """Reject runtime ownership and destruction, including replacement, before any apply."""
    for change in plan.get("resource_changes", []):
        actions = change["change"]["actions"]
        if "delete" in actions:
            raise ValueError("Foundation pipeline refuses resource deletion/replacement: " + change["address"])
        if change.get("type") in {"aws_ecs_task_definition", "aws_ecs_service"} and actions not in [["no-op"], ["read"]]:
            raise ValueError("Runtime tasks already exist or are proposed; use the application deployment flow")


def image_layer_recovery_needed(plan):
    changes = [item for item in plan.get('resource_changes', []) if item['change']['actions'] not in [['no-op'],['read']]]
    missing = [item for item in changes if re.fullmatch(
        r'aws_vpc_security_group_egress_rule\.image_layers\["(?:commerce|experience|integration|ai|identity|migrations)"\]', item['address'])
        and item.get('type') == 'aws_vpc_security_group_egress_rule'
        and item['change']['actions'] == ['create'] and item['change'].get('before') is None]
    # Never conceal destructive foundation changes behind this recovery path.
    return bool(missing) and any(item.get('type') in {'aws_ecs_task_definition','aws_ecs_service'} for item in changes) and not any(
        'delete' in item['change']['actions'] and item.get('type') != 'aws_ecs_task_definition' for item in changes)


def guard_image_layer_recovery(plan):
    resources = {}
    def collect(module):
        resources.update({item['address']:item for item in module.get('resources',[])})
        for child in module.get('child_modules',[]):
            collect(child)
    collect(plan.get('planned_values',{}).get('root_module',{}))
    prefix = resources.get('module.network.aws_vpc_endpoint.s3',{}).get('values',{}).get('prefix_list_id')
    if not isinstance(prefix,str) or not re.fullmatch(r'pl-[0-9a-f]+',prefix):
        raise ValueError('Image-layer recovery cannot verify the S3 gateway prefix list')
    for item in plan.get('resource_changes',[]):
        change = item['change']
        if change['actions'] in [['no-op'],['read']]:
            continue
        match = re.fullmatch(r'aws_vpc_security_group_egress_rule\.image_layers\["(commerce|experience|integration|ai|identity|migrations)"\]',item['address'])
        after = change.get('after') or {}
        owner = match.group(1) if match else ''
        source = ('module.identity.aws_security_group.server' if owner == 'identity' else
                  'module.database.aws_security_group.migration_tasks' if owner == 'migrations' else
                  'module.compute.aws_security_group.service["'+owner+'"]')
        group = resources.get(source,{}).get('values',{}).get('id')
        if (not match or item.get('type') != 'aws_vpc_security_group_egress_rule'
                or change['actions'] != ['create'] or change.get('before') is not None
                or change.get('importing') or item.get('previous_address')
                or not group or after.get('security_group_id') != group
                or after.get('prefix_list_id') != prefix or after.get('ip_protocol') != 'tcp'
                or after.get('from_port') != 443 or after.get('to_port') != 443
                or any(after.get(field) is not None for field in ('cidr_ipv4','cidr_ipv6','referenced_security_group_id'))):
            raise ValueError('Image-layer recovery refuses unrelated or unverified changes: '+item['address'])


def deployment_configuration(state, account, region):
    output = state.get("values", {}).get("outputs", {}).get("deployment_configuration")
    if output is None:
        return None
    snapshot = output.get("value")
    if not isinstance(snapshot, dict):
        raise ValueError("Missing applied deployment configuration")
    variables = snapshot.get("variables", {})
    if snapshot.get("schema_version") != 1 or not isinstance(variables, dict):
        raise ValueError("Unsupported applied deployment configuration")
    # Historical first-account snapshots used a fixed X86_64 architecture.
    variables = {"cpu_architecture": "X86_64", "key_administrator_principal_arn": None, **variables}
    fields = set(re.findall(r'^variable\s+"([^\"]+)"', (ROOT / "infrastructure/terraform/aws/first-account/variables.tf").read_text(), re.MULTILINE))
    if set(variables) != fields:
        raise ValueError("Apply the updated infrastructure configuration before deploying UI; its input snapshot is incomplete")
    if (variables.get("expected_account_id") != account or variables.get("region") != region or
            variables.get("environment") != "stage" or variables.get("zone_name") != "stage.nigson.com" or
            not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", variables.get("frontend_release_id", ""))):
        raise ValueError("Applied deployment configuration does not match this staging account")
    return variables


class Pipeline:
    def __init__(self, account, region, action, *, root=ROOT, work=None, commands=None):
        if not re.fullmatch(r"[0-9]{12}", account or ""):
            raise ValueError("AWS_ACCOUNT_ID must be the twelve-digit account ID")
        if not re.fullmatch(r"[a-z]{2}-[a-z]+-[0-9]+", region):
            raise ValueError("Invalid AWS region")
        if action not in {"bootstrap", "plan", "apply"}:
            raise ValueError("Choose bootstrap, plan or apply")
        if os.environ.get("TF_WORKSPACE", "default") != "default":
            raise ValueError("This pipeline uses the default workspace only")
        self.account, self.region, self.action = account, region, action
        self.root = root
        self.work = work or root / ".build/aws-first-stage/ci"
        self.bootstrap = self.work / "bootstrap"
        self.bucket = f"nigson-{account}-{region}-terraform-state"
        self.key = "nigson/bootstrap/stage/terraform.tfstate"
        self.commands = commands or Commands()

    def tf(self, directory, *args, capture=False):
        return self.commands.call(["terraform", f"-chdir={directory}", *args], capture=capture)

    def s3(self, command, *, key=None, missing=False):
        args = ["s3api", command, "--bucket", self.bucket, "--expected-bucket-owner", self.account,
                "--region", self.region]
        if key is not None:
            args += ["--key", key]
        return self.commands.aws(*args, missing=missing)

    def init(self, directory, *args):
        self.tf(directory, "init", "-input=false", "-lockfile=readonly", *args)

    def plan_apply(self, directory, name, *, apply, extra=(), recover_image_layers=False):
        plan = self.work / (name + ".tfplan")
        self.tf(directory, "plan", "-input=false", "-lock-timeout=5m", *extra, "-out=" + str(plan))
        document = json.loads(self.tf(directory, "show", "-json", str(plan), capture=True))
        try:
            foundation_plan(document)
        except ValueError:
            if not recover_image_layers or not image_layer_recovery_needed(document):
                raise
            print("Partial-runtime recovery: planning only missing S3 image-layer egress rules; runtime changes remain unapplied.")
            plan = self.work / (name + "-image-layer-recovery.tfplan")
            self.tf(directory, "plan", "-input=false", "-lock-timeout=5m", *extra,
                    "-target=aws_vpc_security_group_egress_rule.image_layers", "-out=" + str(plan))
            guard_image_layer_recovery(json.loads(self.tf(directory, "show", "-json", str(plan), capture=True)))
            print("Recovery plan verified: only missing HTTPS rules to the existing S3 gateway prefix list. "
                  "Other foundation changes require a later full plan; resume runtime setup after this recovery.")
        if apply:
            self.tf(directory, "apply", "-input=false", "-lock-timeout=5m", str(plan))
        return plan.name.endswith("-image-layer-recovery.tfplan")

    def prepare_bootstrap(self):
        # Identity is checked before copying config, reading remote state or creating anything.
        identity = self.commands.aws("sts", "get-caller-identity")
        if identity.get("Account") != self.account:
            raise ValueError("AWS credentials resolve to a different account")
        self.bootstrap.mkdir(parents=True, exist_ok=False)
        source = self.root / "infrastructure/terraform/aws/bootstrap"
        for name in ["main.tf", ".terraform.lock.hcl"]:
            shutil.copyfile(source / name, self.bootstrap / name)
        bootstrap_inputs = {
            "expected_account_id": self.account, "region": self.region,
            "environment": "stage", "domain_name": "nigson.com",
            "github_repository": os.environ.get("GITHUB_REPOSITORY", "gopivr/nigson")}
        for name in ("GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY_OWNER_ID"):
            value = os.environ.get(name)
            if value:
                if not re.fullmatch(r"[0-9]+", value):
                    raise ValueError("GitHub repository/owner IDs must be numeric")
                bootstrap_inputs["github_repository_id" if name == "GITHUB_REPOSITORY_ID" else "github_owner_id"] = value
        provider = os.environ.get("GITHUB_OIDC_PROVIDER_ARN")
        if provider:
            bootstrap_inputs["github_oidc_provider_arn"] = provider
        (self.bootstrap / "ci.auto.tfvars.json").write_text(json.dumps(bootstrap_inputs) + "\n")
        bucket_exists = self.s3("head-bucket", missing=True) is not None
        state_exists = bucket_exists and self.s3("head-object", key=self.key, missing=True) is not None
        backend = self.work / "bootstrap-backend.hcl"
        backend.write_text("\n".join(f"{k} = {json.dumps(v)}" for k, v in {
            "bucket": self.bucket, "key": self.key, "region": self.region,
            "encrypt": True, "use_lockfile": True}.items()) + "\n")
        if not state_exists:
            if self.action != "bootstrap":
                raise ValueError("Bootstrap state is missing; run the bootstrap action first")
            zones = self.commands.aws("route53", "list-hosted-zones-by-name", "--dns-name", "stage.nigson.com", "--max-items", "1")
            if any(z["Name"].rstrip(".") == "stage.nigson.com" and not z.get("Config", {}).get("PrivateZone", False)
                   for z in zones["HostedZones"]):
                raise ValueError("Existing staging DNS has no CI bootstrap state; migrate its owning local state first")
            self.init(self.bootstrap)
            if bucket_exists:
                tags = self.s3("get-bucket-tagging")
                tags = {t["Key"]: t["Value"] for t in tags["TagSet"]}
                if any(tags.get(k) != v for k, v in {
                        "Application": "nigson", "Environment": "stage", "ManagedBy": "terraform"}.items()):
                    raise ValueError("Refuse to adopt an unrecognized state bucket")
                # Recover only the bucket from an interrupted bucket-only first apply.
                self.tf(self.bootstrap, "import", "-input=false", "-lock-timeout=5m", "aws_s3_bucket.state", self.bucket)
            else:
                self.plan_apply(self.bootstrap, "state-bucket", apply=True, extra=("-target=aws_s3_bucket.state",))
        (self.bootstrap / "backend.tf").write_text('terraform {\n  backend "s3" {\n  }\n}\n')
        if state_exists:
            self.init(self.bootstrap, "-backend-config=" + str(backend))
        else:
            # Another provisioner must not be overwritten if it created state since our initial check.
            if self.s3("head-object", key=self.key, missing=True) is not None:
                raise ValueError("Bootstrap state appeared concurrently; rerun instead of overwriting it")
            # Persist even a partial future bootstrap apply on S3; runner-local state is never an artifact.
            self.init(self.bootstrap, "-migrate-state", "-force-copy", "-backend-config=" + str(backend))
        if self.action == "bootstrap":
            self.plan_apply(self.bootstrap, "bootstrap", apply=True)
            self.summary("\nGitHub image publishing role: "
                         f"`arn:aws:iam::{self.account}:role/nigson-stage-github-publish`\n"
                         "GitHub deployment role: "
                         f"`arn:aws:iam::{self.account}:role/nigson-stage-github-deploy`\n")

    def run(self):
        self.prepare_bootstrap()
        configuration = json.loads(self.tf(self.bootstrap, "output", "-json", "configuration", capture=True))
        inputs, backend = inputs_module.render(configuration)
        if inputs["environment"] != "stage" or inputs["expected_account_id"] != self.account or inputs["region"] != self.region or inputs["domain_name"] != "nigson.com":
            raise ValueError("Bootstrap outputs do not match the requested staging account")
        nameservers = json.loads(self.tf(self.bootstrap, "output", "-json", "squarespace_nameservers", capture=True))
        if not isinstance(nameservers, list) or len(nameservers) != 4 or not all(
                isinstance(n, str) and re.fullmatch(r"ns-[0-9]+\.awsdns-[0-9]+\.(?:com|net|org|co\.uk)\.?", n) for n in nameservers):
            raise ValueError("Invalid Route 53 nameserver output")
        summary = ["## Nigson staging infrastructure", "", "Squarespace DNS: add these four NS records with host **stage**:", ""]
        summary += ["- `" + n + "`" for n in nameservers]
        summary += ["", "Frontend: https://stage.nigson.com", "API: https://api.stage.nigson.com", "Applications remain inactive in this infrastructure workflow."]
        self.summary("\n".join(summary) + "\n")
        if self.action == "bootstrap":
            return
        if self.action == "apply":
            answer = self.commands.call(["dig", "+short", "NS", "stage.nigson.com"], capture=True)
            if {n.rstrip(".").lower() for n in answer.split()} != {n.rstrip(".").lower() for n in nameservers}:
                raise ValueError("Delegate stage.nigson.com in Squarespace and wait for DNS propagation before apply")
        platform = self.root / "infrastructure/terraform/aws/first-account"
        varfile = self.work / "platform.tfvars.json"
        varfile.write_text(json.dumps(inputs) + "\n")
        platform_backend = self.work / "platform-backend.hcl"
        platform_backend.write_text(backend)
        self.init(platform, "-reconfigure", "-backend-config=" + str(platform_backend))
        state = json.loads(self.tf(platform, "show", "-json", capture=True))
        applied = deployment_configuration(state, self.account, self.region)
        previous = (state.get("values", {}).get("outputs", {}).get("infrastructure", {}).get("value") or {})
        release = applied["frontend_release_id"] if applied is not None else previous.get("frontend_release", "initial")
        if not isinstance(release, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", release):
            raise ValueError("Invalid applied frontend release")
        if applied is not None:
            inputs = dict(applied)
        inputs["frontend_release_id"] = release
        varfile.write_text(json.dumps(inputs) + "\n")
        recovered = self.plan_apply(platform, "platform", apply=self.action == "apply", extra=("-var-file=" + str(varfile),), recover_image_layers=True)
        if self.action == "apply" and os.environ.get("GITHUB_OUTPUT"):
            snapshot = json.loads(self.tf(platform, "output", "-json", "deployment_configuration", capture=True))["variables"]
            phase = str(snapshot["product_phase"])
            architecture = {"ARM64":"arm64", "X86_64":"amd64"}[snapshot.get("cpu_architecture", "X86_64")]
            if phase not in {"1","2","3","4","5"}: raise ValueError("Invalid applied product phase")
            with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                output.write("architecture="+architecture+"\nproduct_phase="+phase+"\n")
        scope = "Image-layer recovery only" if recovered else "Platform"
        self.summary("\n" + scope + " " + ("apply completed" if self.action == "apply" else "plan completed; no infrastructure applied") + ". Review the Terraform output in this run.\n")

    @staticmethod
    def summary(text):
        print(text)
        destination = os.environ.get("GITHUB_STEP_SUMMARY")
        if destination:
            with open(destination, "a") as output:
                output.write(text)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["bootstrap", "plan", "apply"])
    args = parser.parse_args()
    Pipeline(os.environ.get("AWS_EXPECTED_ACCOUNT_ID", ""), os.environ.get("AWS_REGION", "eu-west-1"), args.action, work=ROOT/".build/aws-first-stage"/("ci-"+args.action)).run()


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError) as error:
        raise SystemExit(str(error)) from None
