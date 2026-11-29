#!/usr/bin/env python3
"""Guarded first staging runtime setup from reviewed Terraform inputs and a release receipt."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts/infra' / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
infra = load('runtime_infra', 'first-account-pipeline.py')
deploy = load('runtime_deploy', 'deploy-latest-backend.py')
defaults = load('runtime_defaults', 'runtime-from-state.py')
realm_policy = load('runtime_realm_policy', '../identity/realm_policy.py')


def validate_inputs(applied, resolved, release):
    if applied is None:
        raise ValueError('Apply foundation infrastructure first to record its configuration')
    if applied['activate_applications']:
        raise ValueError('Applications are already activated; use Backend — Deploy Release')
    allowed = {'key_administrator_principal_arn', 'application_environment', 'application_secret_names', 'provider_egress', 'cpu_architecture',
               'publish_task_definitions', 'activate_identity', 'activate_applications', 'image_digests', 'migration_image_digest'}
    if set(applied) != set(resolved) or any(applied[k] != resolved[k] for k in applied.keys() - allowed):
        raise ValueError('Runtime configuration changes foundation/account/phase/frontend inputs; use the infrastructure workflow for those changes')
    if release['product_phase'] != resolved['product_phase'] or resolved['cpu_architecture'] != {'arm64':'ARM64','amd64':'X86_64'}[release['architecture']]:
        raise ValueError('Runtime phase/architecture must match the selected publication')
    owners = ['commerce', 'experience', 'integration'] + (['ai'] if release['product_phase'] == 5 else [])
    settings = resolved['application_environment']
    if not isinstance(settings, dict) or set(settings) != set(owners):
        raise ValueError('Reviewed runtime configuration must provide every owner environment')
    for owner, values in settings.items():
        if not isinstance(values, dict) or values.get('APP_ENV') != 'stage' or values.get('NIGSON_SECURITY_ENABLED') != 'true':
            raise ValueError('Secure staging runtime settings are required for ' + owner)
        if values.get('NIGSON_DB_USER', values.get('SPRING_DATASOURCE_USERNAME')) != 'nigson_' + owner + '_app':
            raise ValueError('Runtime must use its own non-privileged database role: ' + owner)
        if any(k in {'AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN'} or re.search(r'(?:PASSWORD|SECRET(?:_KEY)?|TOKEN|API_KEY|PRIVATE_KEY(?:_PKCS8_BASE64)?|LOCAL_KEY|CREDENTIALS?)$', k, re.I) for k in values):
            raise ValueError('Secret values must be referenced through application_secret_names, not application_environment')
    names = resolved['application_secret_names']
    if not isinstance(names, dict) or not set(names).issubset(owners) or any(
            not isinstance(items, list) or any(not isinstance(name, str) or not re.fullmatch(r'[A-Z][A-Z0-9_]*', name) for name in items)
            for items in names.values()):
        raise ValueError('application_secret_names must contain owner-scoped environment variable names, never secret values')
    if applied['activate_identity'] and (applied['image_digests'] != resolved['image_digests'] or applied['migration_image_digest'] != resolved['migration_image_digest']):
        raise ValueError('Partial identity activation must resume the same release; inspect schema compatibility before changing images')
    if not resolved['publish_task_definitions'] or resolved['activate_applications'] or resolved['activate_identity'] != applied['activate_identity']:
        raise ValueError('Template phase must preserve identity state and leave applications stopped')
    return resolved


def missing_owner_database_rule(plan, resource):
    """Allow only a missing, state-bound owner -> PostgreSQL outbound rule."""
    match = re.fullmatch(r'aws_vpc_security_group_egress_rule\.owner_database\["(commerce|experience|integration|ai)"\]', resource.get('address', ''))
    detail = resource.get('change', {})
    if (not match or resource.get('type') != 'aws_vpc_security_group_egress_rule'
            or detail.get('actions') != ['create'] or detail.get('before') is not None
            or detail.get('importing') or resource.get('previous_address')):
        return False
    owner = match.group(1)
    planned = plan.get('planned_values', {})
    metadata = planned.get('outputs', {}).get('deployment_configuration', {}).get('value') or {}
    if not isinstance(metadata, dict):
        return False
    variables = metadata.get('variables') or {}
    if not isinstance(variables, dict):
        return False
    if (variables.get('environment') != 'stage' or type(variables.get('product_phase')) is not int
            or variables['product_phase'] not in range(1, 6) or (owner == 'ai' and variables['product_phase'] != 5)):
        return False
    account, region = variables.get('expected_account_id', ''), variables.get('region', '')
    if not isinstance(account, str) or not re.fullmatch(r'[0-9]{12}', account) or not isinstance(region, str) or not re.fullmatch(r'[a-z]{2}-[a-z]+-[0-9]+', region):
        return False
    resources = {}
    def collect(module):
        for item in module.get('resources', []):
            resources[item['address']] = item
        for child in module.get('child_modules', []):
            collect(child)
    collect(planned.get('root_module', {}))
    source = resources.get(f'module.compute.aws_security_group.service["{owner}"]', {})
    target = resources.get('module.database.aws_security_group.database', {})
    vpc = resources.get('module.network.aws_vpc.main', {}).get('values', {}).get('id')
    if not isinstance(vpc, str) or not re.fullmatch(r'vpc-[a-f0-9]{8,17}', vpc):
        return False
    for group, name, service in [(source, f'nigson-stage-{owner}', owner), (target, 'nigson-stage-commerce-database', None)]:
        values = group.get('values') or {}
        if not isinstance(values, dict):
            return False
        group_id = values.get('id', '')
        tags = values.get('tags_all') or {}
        if not isinstance(tags, dict):
            return False
        if (group.get('type') != 'aws_security_group' or not isinstance(group_id, str)
                or not re.fullmatch(r'sg-[a-f0-9]{8,17}', group_id)
                or values.get('arn') != f'arn:aws:ec2:{region}:{account}:security-group/{group_id}'
                or values.get('name') != name or values.get('vpc_id') != vpc
                or tags.get('Application') != 'nigson' or tags.get('Environment') != 'stage'
                or (service is not None and tags.get('Service') != service)):
            return False
    after, unknown = detail.get('after') or {}, detail.get('after_unknown') or {}
    if not isinstance(after, dict) or not isinstance(unknown, dict):
        return False
    fields = ['security_group_id', 'referenced_security_group_id', 'ip_protocol', 'from_port', 'to_port', 'cidr_ipv4', 'cidr_ipv6', 'prefix_list_id', 'tags_all']
    def contains_unknown(value):
        if isinstance(value, dict):
            return any(contains_unknown(item) for item in value.values())
        if isinstance(value, list):
            return any(contains_unknown(item) for item in value)
        return value not in (None, False)
    if any(contains_unknown(unknown.get(field)) for field in fields):
        return False
    tags = after.get('tags_all') or {}
    if not isinstance(tags, dict):
        return False
    return (source['values']['id'] != target['values']['id']
        and after.get('security_group_id') == source['values']['id']
        and after.get('referenced_security_group_id') == target['values']['id']
        and after.get('ip_protocol') == 'tcp'
        and type(after.get('from_port')) is int and after['from_port'] == 5432
        and type(after.get('to_port')) is int and after['to_port'] == 5432
        and all(after.get(field) is None or after.get(field) == '' for field in ['cidr_ipv4', 'cidr_ipv6', 'prefix_list_id'])
        and tags.get('Application') == 'nigson' and tags.get('Environment') == 'stage')


def safe_plan_change(resource):
    """Report infrastructure drift without task payloads, state or secret values."""
    change = resource.get('change', {})
    before, after = change.get('before') or {}, change.get('after') or {}
    keys = set(before) | set(after)
    result = {'address':resource['address'], 'type':resource.get('type'), 'actions':change.get('actions',[]),
              'changed_fields':sorted(key for key in keys if before.get(key) != after.get(key))}
    if resource.get('type') == 'aws_ecs_task_definition':
        result['deposed_revision'] = bool(resource.get('deposed'))
        result['retention_enabled_before'] = before.get('skip_destroy') is True
    if resource.get('type') == 'aws_db_parameter_group':
        allowed = {'rds.force_ssl':{'0','1'}, 'log_statement':{'none','ddl','mod','all'},
                   'log_min_error_statement':{'debug5','debug4','debug3','debug2','debug1','info','notice','warning','error','log','fatal','panic'}}
        def parameters(values):
            return {entry['name']:entry for entry in (values.get('parameter') or []) if isinstance(entry,dict) and 'name' in entry}
        old, new = parameters(before), parameters(after)
        changes = []
        for name in sorted(set(old) | set(new)):
            previous, desired = old.get(name,{}), new.get(name,{})
            if previous == desired:
                continue
            def value(entry):
                raw = entry.get('value')
                return 'unset' if raw is None else raw if isinstance(raw,str) and raw in allowed.get(name,set()) else '<redacted>'
            def method(entry):
                raw = entry.get('apply_method')
                return 'unset' if raw is None else raw if isinstance(raw,str) and raw in {'immediate','pending-reboot'} else '<redacted>'
            # Only known TLS/logging values are safe to print. Other parameter values stay redacted.
            safe_name = name if re.fullmatch(r'[A-Za-z0-9_.-]{1,128}',name) else '<redacted>'
            changes.append({'name':safe_name,'before':value(previous),'after':value(desired),
                            'apply_method_before':method(previous),'apply_method_after':method(desired)})
        result['parameter_changes'] = changes
    return result


class RuntimePlanRejected(ValueError):
    def __init__(self, violations):
        self.changes = [details for _,details in violations]
        lines = []
        for reason, details in violations[:50]:
            line = reason + ' (actions: ' + '/'.join(details['actions']) + '; changed fields: ' + ', '.join(details['changed_fields']) + ')'
            if 'deposed_revision' in details:
                line += '; deposed revision: ' + str(details['deposed_revision']).lower()
                line += '; retention enabled before: ' + str(details['retention_enabled_before']).lower()
            for parameter in details.get('parameter_changes',[]):
                line += '\n  parameter ' + parameter['name'] + ': ' + parameter['before'] + ' -> ' + parameter['after']
                line += '; apply method: ' + parameter['apply_method_before'] + ' -> ' + parameter['apply_method_after']
            lines.append(line)
        if len(violations)>50:
            lines.append('Additional blockers are recorded in the sanitized deployment artifact.')
        super().__init__('Runtime plan blocked ('+str(len(violations))+' resource changes):\n'+'\n'.join(lines))


def task_revision_change(resource):
    """Only known runtime templates may register a replacement revision."""
    if resource.get('type') != 'aws_ecs_task_definition':
        return False
    address = resource.get('address', '')
    if not re.fullmatch(
        r'(?:aws_ecs_task_definition\.setup\["(?:database|realm)"\]|'
        r'module\.identity\.aws_ecs_task_definition\.(?:identity|bootstrap)\[0\]|'
        r'module\.(?:compute\.aws_ecs_task_definition\.service|migrations\[0\]\.aws_ecs_task_definition\.migration)\["(?:commerce|experience|integration|ai)"\])', address):
        return False
    change = resource['change']
    return (change.get('actions') == ['create', 'delete']
            and bool(change.get('before'))
            and (change.get('after') or {}).get('skip_destroy') is True
            and not change.get('importing') and not resource.get('previous_address'))


def retained_deposed_revision(plan, resource):
    """Permit state cleanup only; skip_destroy prevents ECS deregistration."""
    change = resource.get('change', {})
    before = change.get('before') or {}
    deposed = resource.get('deposed')
    if (not isinstance(deposed, str) or not re.fullmatch(r'[0-9a-f]{8}', deposed)
            or change.get('actions') != ['delete'] or change.get('after') is not None
            or before.get('skip_destroy') is not True or change.get('importing')
            or resource.get('previous_address')):
        return False
    # Reuse the exact template allowlist without permitting general deletions.
    probe = dict(resource, change=dict(change, actions=['create','delete'], after={'skip_destroy':True}))
    if not task_revision_change(probe):
        return False
    candidates = []
    def collect(module):
        candidates.extend(item for item in module.get('resources', [])
                          if item.get('address') == resource['address'])
        for child in module.get('child_modules', []):
            collect(child)
    collect(plan.get('planned_values', {}).get('root_module', {}))
    if len(candidates) != 1:
        return False
    survivor = candidates[0]
    values = survivor.get('values') or {}
    old, new = before.get('arn'), values.get('arn')
    pattern = r'arn:aws:ecs:([a-z]{2}-[a-z]+-[0-9]+):([0-9]{12}):task-definition/(nigson-stage-[A-Za-z0-9_-]+):([0-9]+)'
    previous = re.fullmatch(pattern, old) if isinstance(old,str) else None
    current = re.fullmatch(pattern, new) if isinstance(new,str) else None
    if (survivor.get('type') != 'aws_ecs_task_definition' or values.get('skip_destroy') is not True
            or previous is None or before.get('family') != values.get('family')
            or values.get('family') != previous.group(3)):
        return False
    if current is not None:
        return previous.groups()[:3] == current.groups()[:3] and old != new
    # A replacement survivor has no ARN yet: Terraform omits computed unknowns
    # from planned_values. Require an explicit, separately guarded registration.
    if new is not None:
        return False
    registrations = [item for item in plan.get('resource_changes', [])
                     if item.get('address') == resource['address'] and not item.get('deposed')]
    if len(registrations) != 1:
        return False
    registration = registrations[0]
    detail = registration.get('change', {})
    desired = detail.get('after') or {}
    if (registration.get('type') != 'aws_ecs_task_definition'
            or detail.get('actions') not in [['create'], ['create','delete']]
            or detail.get('importing') or registration.get('previous_address')
            or desired.get('skip_destroy') is not True or desired.get('family') != before.get('family')
            or (detail.get('after_unknown') or {}).get('arn') is not True):
        return False
    variables = (plan.get('planned_values', {}).get('outputs', {})
                 .get('deployment_configuration', {}).get('value') or {}).get('variables') or {}
    return (variables.get('environment') == 'stage'
            and variables.get('expected_account_id') == previous.group(2)
            and variables.get('region') == previous.group(1))


# Report all blockers before any apply; runtime never changes RDS configuration.
def guard_plan(plan):
    violations = []
    for resource in plan.get('resource_changes', []):
        actions = resource['change']['actions']
        if actions in [['no-op'], ['read']]:
            continue
        address = resource['address']
        reason = None
        if resource.get('type') == 'aws_db_parameter_group':
            reason = ('Runtime setup requires foundation database reconciliation: ' + address +
                '. Review Backend — AWS Infrastructure action plan, then apply the approved foundation changes. '
                'Runtime setup does not modify RDS parameters or reboot databases')
        elif address.startswith(('aws_vpc_security_group_egress_rule.', 'aws_vpc_security_group_ingress_rule.')):
            if missing_owner_database_rule(plan, resource):
                continue
            reason = ('Runtime setup requires foundation network reconciliation: ' + address +
                '. Run Backend — AWS Infrastructure with action apply from the updated default branch, reviewing any rule replacement there. '
                'Only missing, plan-verified owner-to-database TCP 5432 rules may be created by runtime setup')
        elif task_revision_change(resource) or retained_deposed_revision(plan, resource):
            continue
        elif 'delete' in actions or not address.startswith(('module.compute.', 'module.identity.', 'module.migrations[0].', 'module.secrets.', 'aws_iam_role.setup_execution[', 'aws_iam_role.setup_task[', 'aws_iam_role_policy.setup_execution[', 'aws_ecs_task_definition.setup[')):
            reason = 'Runtime setup refuses deletion/replacement or unrelated infrastructure changes: ' + address
            if resource.get('deposed') and resource.get('type') == 'aws_ecs_task_definition':
                reason += '. Retained cleanup requires a same-family survivor with a different ARN or a verified pending registration'
        elif resource.get('type') in {'aws_db_instance', 'aws_kms_key', 'aws_kms_alias', 'aws_ecr_repository'}:
            reason = 'Runtime setup refuses foundational resource changes: ' + address
        if reason:
            if resource.get('deposed') and resource.get('type') == 'aws_ecs_task_definition':
                survivors = []
                def inspect(module):
                    survivors.extend(item for item in module.get('resources', []) if item.get('address') == address)
                    for child in module.get('child_modules', []):
                        inspect(child)
                inspect(plan.get('planned_values', {}).get('root_module', {}))
                values = (survivors[0].get('values') or {}) if len(survivors) == 1 else {}
                previous = resource['change'].get('before') or {}
                registrations = [item for item in plan.get('resource_changes', []) if item.get('address') == address and not item.get('deposed')]
                reason += ('; survivor present: ' + str(len(survivors) == 1).lower()
                           + '; survivor ARN known: ' + str(bool(values.get('arn'))).lower()
                           + '; survivor retention: ' + str(values.get('skip_destroy') is True).lower()
                           + '; survivor same family: ' + str(bool(values) and values.get('family') == previous.get('family')).lower()
                           + '; survivor same ARN: ' + str(bool(values.get('arn')) and values.get('arn') == previous.get('arn')).lower()
                           + '; current registration present: ' + str(len(registrations) == 1).lower())
            violations.append((reason,safe_plan_change(resource)))
    if violations:
        raise RuntimePlanRejected(violations)


def stopped_task_diagnostic(task, container_name):
    """Classify ECS startup failures without logging provider payloads or secrets."""
    stop_code = task.get('stopCode')
    allowed_codes = {'TaskFailedToStart','EssentialContainerExited','UserInitiated',
                     'ServiceSchedulerInitiated','SpotInterruption','TerminationNotice'}
    result = {'stop_code': stop_code if stop_code in allowed_codes else 'UNKNOWN'}
    containers = [item for item in task.get('containers', []) if item.get('name') == container_name]
    text = str(task.get('stoppedReason', '')) + '\n' + '\n'.join(str(item.get('reason','')) for item in containers)
    categories = []
    for marker, category in (
        ('ResourceInitializationError','RESOURCE_INITIALIZATION_ERROR'),
        ('CannotPullContainerError','IMAGE_PULL_FAILED'),
        ('CannotStartContainerError','CONTAINER_START_FAILED'),
        ('AccessDeniedException','ACCESS_DENIED'), ('AccessDenied','ACCESS_DENIED'),
        ('unable to pull secrets','SECRET_RETRIEVAL_FAILED'),
        ('unable to retrieve secret','SECRET_RETRIEVAL_FAILED'),
        ('secretsmanager','SECRETS_MANAGER'), ('kms:Decrypt','KMS_DECRYPT'),
        ('failed to initialize logging driver','LOG_INITIALIZATION_FAILED'),
        ('failed to create Cloudwatch log stream','LOG_INITIALIZATION_FAILED'),
        ('exec format error','EXEC_FORMAT_ERROR'),
        ('no matching manifest','IMAGE_PLATFORM_MISMATCH'),
        ('i/o timeout','NETWORK_TIMEOUT'), ('context deadline exceeded','NETWORK_TIMEOUT'),
        ('ResourceNotFoundException','RESOURCE_NOT_FOUND'),
        ('does not have the AWSCURRENT','SECRET_CURRENT_VERSION_MISSING'),
    ):
        if marker.lower() in text.lower() and category not in categories:
            categories.append(category)
    result['categories'] = categories or ['UNCLASSIFIED_STOP_REASON']
    result['container_present'] = len(containers) == 1
    if len(containers) == 1 and type(containers[0].get('exitCode')) is int:
        result['exit_code'] = containers[0]['exitCode']
    return result


def check_realm(issuer):
    # Validate the public route and realm over real, certificate-verified HTTPS.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    try:
        opener = urllib.request.build_opener(NoRedirect())
        with opener.open(issuer + '/.well-known/openid-configuration', timeout=20) as result:
            content = result.read(65537)
        if len(content) > 65536 or json.loads(content).get('issuer') != issuer:
            raise ValueError('issuer mismatch')
    except Exception:
        raise ValueError('Keycloak is running but the staging realm is not ready. Configure it with scripts/identity/provision.py through the private admin endpoint, then resume the same release; applications remain stopped') from None


class RuntimeSetup:
    def __init__(self, pipeline, aws, release, apply, realm_check=check_realm):
        self.pipeline, self.aws, self.release, self.apply = pipeline, aws, release, apply
        self.platform = pipeline.root / 'infrastructure/terraform/aws/first-account'
        self.realm_check = realm_check
        self.runner = None

    def plan(self, values, label, apply=False, reviewed=None):
        varfile = self.pipeline.work / (label + '.tfvars.json')
        with open(varfile, 'w', opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
            json.dump(values, output)
        plan = self.pipeline.work / (label + '.tfplan')
        args = ['plan', '-input=false', '-lock-timeout=5m']
        if reviewed:
            # Preserve applied foundation values, allow only reviewed runtime changes,
            # then bind deployment flags and images to the immutable release cohort.
            baseline = self.pipeline.work / 'applied.tfvars.json'
            baseline.write_text(json.dumps(self.applied)); baseline.chmod(0o600)
            args += ['-var-file=' + str(baseline), '-var-file=' + str(reviewed)]
        args += ['-var-file=' + str(varfile), '-out=' + str(plan)]
        # Do not print raw plans/configuration; validate before emitting safe addresses.
        self.pipeline.tf(self.platform, *args, capture=True)
        document = json.loads(self.pipeline.tf(self.platform, 'show', '-json', str(plan), capture=True))
        try:
            guard_plan(document)
        except RuntimePlanRejected as error:
            if self.runner is not None:
                self.runner.record['blocked_plan']={'phase':label,'changes':error.changes}
                self.runner.save()
            raise
        for change in document.get('resource_changes', []):
            if change['change']['actions'] != ['no-op']:
                print('/'.join(change['change']['actions']) + ': ' + change['address'])
        if apply:
            self.pipeline.tf(self.platform, 'apply', '-json', '-input=false', '-lock-timeout=5m', str(plan), capture=True)
        return document

    def check_secret_versions(self, infrastructure):
        missing = []
        for owner, entries in infrastructure['secret_arns'].items():
            for name, arn in entries.items():
                if owner == 'identity' and name in {'tls_key','tls_certificate'}:
                    continue  # Generated target TLS never consumes these legacy containers.
                prefix = f'arn:aws:secretsmanager:{self.release["region"]}:{self.release["account_id"]}:secret:nigson/stage/{owner}/'
                if not isinstance(arn, str) or not arn.startswith(prefix):
                    raise ValueError('Unexpected runtime secret location')
                metadata = self.aws.call('secretsmanager', 'describe-secret', secret_id=arn)
                if not any('AWSCURRENT' in stages for stages in metadata.get('VersionIdsToStages', {}).values()):
                    missing.append(owner + '/' + name)
        if missing:
            raise ValueError('Task templates are provisioned. Populate these Secrets Manager entries, then resume runtime-apply: ' + ', '.join(sorted(missing)))

    def run_setup_task(self, infrastructure, mode):
        import base64
        import hashlib
        import zlib
        runner=self.runner
        definition=infrastructure['setup_task_definitions'][mode]
        expected=f'nigson-stage-{mode}-setup'
        if not re.fullmatch(rf'arn:aws:ecs:{runner.region}:{runner.account}:task-definition/{expected}:[0-9]+',definition):
            raise ValueError('Unexpected runtime setup task ARN')
        td=self.aws.call('ecs','describe-task-definition',task_definition=definition)['taskDefinition']
        containers=td.get('containerDefinitions',[])
        if (td.get('taskDefinitionArn')!=definition or len(containers)!=1 or containers[0].get('name')!='runtime-setup'
                or containers[0].get('image')!=self.release['components']['operations']['image']):
            raise ValueError('Runtime setup task is not bound to the selected operations image')
        overrides={}
        if mode=='realm':
            policy=realm_policy.realm_policy('nigson-stage',infrastructure['frontend_url']+'/bff/callback',self.release['product_phase'],self.applied['policy_revision'],'stage',self.applied['log_retention_days']*86400)
            encoded=base64.b64encode(zlib.compress(json.dumps(policy).encode())).decode()
            overrides={'containerOverrides':[{'name':'runtime-setup','environment':[{'name':'SETUP_REALM_POLICY','value':encoded}]}]}
        token=hashlib.sha256((definition+self.release['source_commit']+json.dumps(overrides,sort_keys=True)).encode()).hexdigest()
        receipt={'status':'UNKNOWN','task_definition':definition,'client_token':token}
        runner.record.setdefault('setup_tasks',{})[mode]=receipt;runner.save()
        response=self.aws.call('ecs','run-task',cluster=runner.cluster,task_definition=definition,client_token=token,
            launch_type='FARGATE',enable_execute_command=False,
            network_configuration={'awsvpcConfiguration':{'subnets':infrastructure['private_subnet_ids'],
                'securityGroups':[infrastructure['setup_security_group_id']],'assignPublicIp':'DISABLED'}},**({'overrides':overrides} if overrides else {}))
        if response.get('failures') or len(response.get('tasks',[]))!=1:
            raise RuntimeError('Runtime '+mode+' setup launch is UNKNOWN; inspect the receipt before retrying')
        receipt['task_arn']=response['tasks'][0]['taskArn'];runner.save()
        if not re.fullmatch(rf'arn:aws:ecs:{runner.region}:{runner.account}:task/nigson-stage/[a-fA-F0-9]+',receipt['task_arn']):
            raise ValueError('Runtime setup task belongs to another cluster')
        self.aws.wait('tasks-stopped',cluster=runner.cluster,tasks=[receipt['task_arn']])
        details=self.aws.call('ecs','describe-tasks',cluster=runner.cluster,tasks=[receipt['task_arn']])
        tasks=details.get('tasks',[])
        if details.get('failures') or len(tasks)!=1 or tasks[0].get('lastStatus')!='STOPPED':
            raise RuntimeError('Runtime '+mode+' setup is UNKNOWN; inspect the receipt before retrying')
        exits=[container.get('exitCode') for container in tasks[0].get('containers',[]) if container.get('name')=='runtime-setup']
        if len(exits)!=1 or type(exits[0]) is not int:
            diagnostic=stopped_task_diagnostic(tasks[0], 'runtime-setup')
            receipt['stopped_task']=diagnostic
            if diagnostic['stop_code']=='TaskFailedToStart':
                receipt['status']='FAILED_TO_START'
            runner.save()
            summary=diagnostic['stop_code']+'; '+', '.join(diagnostic['categories'])
            raise RuntimeError('Runtime '+mode+' task has no exit code: '+summary+
                '. Inspect this stopped ECS task in nigson-stage: '+receipt['task_arn']+
                '. No subsequent setup steps were started; do not blindly retry')
        receipt['exit_code']=exits[0]
        receipt['status']='SUCCEEDED' if exits[0]==0 else 'FAILED'
        receipt['log_group']='/nigson/stage/commerce'
        receipt['log_stream']=mode+'-setup/runtime-setup/'+receipt['task_arn'].rsplit('/',1)[1]
        runner.save()
        if exits[0]!=0:
            raise RuntimeError('Runtime '+mode+' setup failed (exit '+str(exits[0])+'). CloudWatch log group: '+
                receipt['log_group']+'; stream: '+receipt['log_stream']+'; no automatic retry')

    def run_bootstrap(self, infrastructure):
        runner = self.runner
        if self.applied['activate_identity']:
            return
        # Keycloak requires every server node stopped before offline bootstrap.
        response = self.aws.call('ecs', 'describe-services', cluster=runner.cluster, services=[runner.family('identity')])
        if any(failure.get('reason') != 'MISSING' for failure in response.get('failures', [])):
            raise ValueError('Cannot establish whether identity is stopped; bootstrap refused')
        if any(service.get('runningCount', 0) or service.get('pendingCount', 0) or service.get('desiredCount', 0) for service in response.get('services', [])):
            raise ValueError('Stop all identity service tasks before the initial offline administrator bootstrap')
        if self.aws.call('ecs', 'list-tasks', cluster=runner.cluster, family=runner.family('identity'), desired_status='RUNNING').get('taskArns'):
            raise ValueError('Identity nodes are still present; offline bootstrap refused')
        definition = infrastructure['identity_bootstrap_task_definition']
        if not re.fullmatch(rf'arn:aws:ecs:{runner.region}:{runner.account}:task-definition/nigson-stage-identity-bootstrap:[0-9]+', definition or ''):
            raise ValueError('Provisioned identity bootstrap task does not match staging')
        receipt = {'status':'UNKNOWN','task_definition':definition}
        runner.record['identity_bootstrap'] = receipt; runner.save()
        # Stable business token across retries. On uncertainty inspect the task before rerun.
        import hashlib
        token = hashlib.sha256((runner.cluster + definition + self.release['source_commit']).encode()).hexdigest()
        receipt['client_token'] = token; runner.save()
        response = self.aws.call('ecs', 'run-task', cluster=runner.cluster, task_definition=definition,
            client_token=token, launch_type='FARGATE', enable_execute_command=False, network_configuration={'awsvpcConfiguration': {
                'subnets':infrastructure['private_subnet_ids'], 'securityGroups':[infrastructure['identity_security_group_id']], 'assignPublicIp':'DISABLED'}})
        if response.get('failures') or len(response.get('tasks', [])) != 1:
            raise RuntimeError('Identity bootstrap launch is UNKNOWN; inspect its receipt before retrying')
        receipt['task_arn'] = response['tasks'][0]['taskArn']; runner.save()
        if not re.fullmatch(rf'arn:aws:ecs:{runner.region}:{runner.account}:task/nigson-stage/[a-fA-F0-9]+', receipt['task_arn']):
            raise ValueError('Unexpected identity bootstrap task ARN')
        self.aws.wait('tasks-stopped', cluster=runner.cluster, tasks=[receipt['task_arn']])
        details = self.aws.call('ecs','describe-tasks',cluster=runner.cluster,tasks=[receipt['task_arn']])
        tasks = details.get('tasks', [])
        if details.get('failures') or len(tasks) != 1 or tasks[0].get('lastStatus') != 'STOPPED':
            raise RuntimeError('Identity bootstrap outcome is UNKNOWN; inspect receipt before retrying')
        exits = [c.get('exitCode') for c in tasks[0].get('containers',[]) if c.get('name') == 'keycloak']
        if len(exits) != 1 or type(exits[0]) is not int:
            raise RuntimeError('Identity bootstrap outcome is UNKNOWN; inspect the task before retrying')
        if exits != [0]:
            receipt['status'] = 'FAILED'; runner.save()
            raise RuntimeError('Identity bootstrap failed; services remain stopped. Verify the identity database role/password and bootstrap credentials')
        receipt['status'] = 'SUCCEEDED'; runner.save()

    def activate_provisioned(self, infrastructure, services):
        """Promote only exact Terraform-applied, release-qualified task revisions."""
        runner = self.runner
        definitions = infrastructure.get('runtime_task_definitions') or {}
        # Verify the whole requested cohort before changing any service.
        candidates = {}
        for service in services:
            definition = definitions.get(service)
            if not isinstance(definition,str) or not re.fullmatch(
                    rf'arn:aws:ecs:{runner.region}:{runner.account}:task-definition/{re.escape(runner.family(service))}:[0-9]+',definition):
                raise ValueError('Missing exact Terraform runtime task revision for '+service)
            template = runner.template(service, definition)
            if not template['matches_release']:
                raise ValueError('Terraform runtime task revision does not match the selected image/architecture: '+service)
            candidates[service] = definition
        response = self.aws.call('ecs','describe-services',cluster=runner.cluster,
                                 services=[runner.family(service) for service in services])
        states = response.get('services',[])
        by_name = {state.get('serviceName'):state for state in states}
        if (response.get('failures') or len(states)!=len(services) or len(by_name)!=len(services)
                or any(by_name.get(runner.family(service),{}).get('status')!='ACTIVE'
                       or by_name.get(runner.family(service),{}).get('clusterArn')!=runner.cluster for service in services)):
            raise ValueError('Provisioned runtime services are unavailable for activation')
        for service, definition in candidates.items():
            runner.record['task_definitions'][service] = definition
            runner.save()
            if by_name[runner.family(service)].get('taskDefinition') != definition:
                # Terraform intentionally ignores task_definition after creation;
                # application deployment owns promotions, including partial resumes.
                self.aws.call('ecs','update-service',cluster=runner.cluster,service=runner.family(service),task_definition=definition)
            runner.stable(service,definition)

    def run(self):
        if 'operations' not in self.release['components']:
            raise ValueError('Publish a new complete image release including the scan-qualified operations image before initial setup')
        self.pipeline.prepare_bootstrap()
        bootstrap = json.loads(self.pipeline.tf(self.pipeline.bootstrap, 'output', '-json', 'configuration', capture=True))
        inputs, backend = infra.inputs_module.render(bootstrap)
        if inputs['expected_account_id'] != self.release['account_id'] or inputs['region'] != self.release['region'] or inputs['environment'] != 'stage':
            raise ValueError('Runtime bootstrap state does not match the selected staging release')
        backend_file = self.pipeline.work / 'runtime-backend.hcl'; backend_file.write_text(backend)
        self.pipeline.init(self.platform, '-reconfigure', '-backend-config=' + str(backend_file))
        state = json.loads(self.pipeline.tf(self.platform, 'show', '-json', capture=True))
        self.applied = infra.deployment_configuration(state, self.release['account_id'], self.release['region'])
        if self.applied is None:
            raise ValueError('Apply foundation infrastructure first')
        if self.applied['activate_applications']:
            raise ValueError('Applications already activated; use Backend — Deploy Release')
        infrastructure = state['values']['outputs']['infrastructure']['value']
        self.runner = deploy.Deployer(self.release,self.aws,self.pipeline.root/'.build/backend-deploy')
        runner = self.runner
        try:
            if self.aws.call('sts','get-caller-identity').get('Account') != self.release['account_id']:
                raise ValueError('AWS identity does not match release account')
            runner.check_scans()
            resolved = defaults.derive(self.applied, infrastructure, self.release, self.aws)
            values = validate_inputs(self.applied,resolved,self.release)
            final = dict(values,activate_identity=True,activate_applications=True)
            self.plan(final,'runtime-activation-preview')
            if not self.apply:
                runner.record['status']='RUNTIME_PLAN_ONLY'; return
            self.plan(values,'runtime-templates',apply=True)
            infrastructure = json.loads(self.pipeline.tf(self.platform,'output','-json','infrastructure',capture=True))
            defaults.seed_internal(infrastructure, self.release, self.aws)
            self.check_secret_versions(infrastructure)
            self.run_setup_task(infrastructure, "database")
            network = json.loads(self.pipeline.tf(self.platform,'output','-json','migrations',capture=True))
            if (network['cluster_arn'] != runner.cluster or network['environment'] != 'stage' or network['region'] != runner.region
                    or set(network['task_definition_arns']) != set(runner.owners)):
                raise ValueError('Migration network/output does not match the selected release')
            runner.migration_network={'awsvpcConfiguration':{'subnets':network['private_subnet_ids'],'securityGroups':[network['security_group_id']],'assignPublicIp':'DISABLED'}}
            for owner in runner.owners:
                template=runner.template(owner,network['task_definition_arns'][owner],True)
                if not template['reuse']:
                    raise ValueError('Provisioned migration template does not match the selected release')
                runner.migrate(owner,template['previous'])
            self.run_bootstrap(infrastructure)
            self.plan(dict(values,activate_identity=True),'runtime-identity',apply=True)
            infrastructure = json.loads(self.pipeline.tf(self.platform,'output','-json','infrastructure',capture=True))
            self.activate_provisioned(infrastructure, ['identity'])
            self.run_setup_task(infrastructure, "realm")
            self.realm_check('https://auth.stage.nigson.com/realms/nigson-stage')
            self.plan(final,'runtime-activation',apply=True)
            infrastructure = json.loads(self.pipeline.tf(self.platform,'output','-json','infrastructure',capture=True))
            self.activate_provisioned(infrastructure, runner.owners)
            runner.record['status']='RUNTIME_ACTIVATED'
        except (ValueError,RuntimeError,KeyError,OSError):
            runner.record['status']='RUNTIME_SETUP_STOPPED_OPERATOR_ACTION_REQUIRED'
            raise
        finally:
            runner.save()


def detect_first_runtime(aws, release):
    owners=['commerce','experience','integration']+(['ai'] if release['product_phase']==5 else [])
    cluster=f'arn:aws:ecs:{release["region"]}:{release["account_id"]}:cluster/nigson-{release["environment"]}'
    expected={f'nigson-{release["environment"]}-{owner}' for owner in owners}
    response=aws.call('ecs','describe-services',cluster=cluster,services=sorted(expected))
    if any(item.get('reason')!='MISSING' for item in response.get('failures',[])):
        raise ValueError('Unable to determine initial runtime state')
    found={item['serviceName'] for item in response.get('services',[]) if item.get('status')=='ACTIVE'}
    if found-expected or (found and found!=expected):
        raise ValueError('Partially missing application services require inspection; automatic initial provisioning refused')
    required=not found
    if required and release['environment']!='stage':raise ValueError('Automatic initial provisioning targets the first-account staging state only')
    return required


if __name__ == '__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['detect','runtime-plan','runtime-apply'])
    parser.add_argument('--receipt',type=Path,required=True)
    args=parser.parse_args()
    try:
        release=deploy.validate_release(json.loads(args.receipt.read_text()),'stage',os.environ.get('AWS_EXPECTED_ACCOUNT_ID',''),os.environ.get('AWS_REGION',''),
            os.environ.get('SOURCE_COMMIT',''),os.environ.get('SOURCE_RUN_ID',''),os.environ.get('SOURCE_RUN_ATTEMPT',''))
        if args.action=='detect':
            required=detect_first_runtime(deploy.AWS(),release)
            with open(os.environ['GITHUB_OUTPUT'],'a') as output:output.write('required='+str(required).lower()+'\n')
            raise SystemExit(0)
        pipeline=infra.Pipeline(release['account_id'],release['region'],'plan')
        RuntimeSetup(pipeline,deploy.AWS(),release,args.action=='runtime-apply').run()
        print('Runtime activation completed' if args.action=='runtime-apply' else 'Runtime plan completed; no changes applied')
    except (ValueError,RuntimeError,KeyError,OSError) as error:
        raise SystemExit(str(error)) from None
