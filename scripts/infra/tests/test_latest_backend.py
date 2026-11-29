"""Offline latest-artifact deployment tests; no AWS or GitHub requests."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts/infra' / file)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module
D = load('latest_backend', 'deploy-latest-backend.py')
S = load('select_backend', 'select-backend-release.py')
ACCOUNT, REGION, COMMIT = '123456789012', 'us-east-2', 'a' * 40
DIGEST, SCAN = 'sha256:' + 'b' * 64, 'sha256:' + 'c' * 64


def release(environment='stage', phase=1):
    names = ['commerce', 'experience', 'integration', 'identity', 'migration'] + (['ai'] if phase == 5 else [])
    return {'schema_version': 1, 'environment': environment, 'account_id': ACCOUNT, 'region': REGION,
            'architecture': 'arm64', 'product_phase': phase, 'source_commit': COMMIT,
            'source_run_id': '123', 'source_run_attempt': '1', 'components': {
                name: {'image': f'{ACCOUNT}.dkr.ecr.{REGION}.amazonaws.com/nigson/{environment}/' + ('commerce' if name == 'migration' else name) + '@' + DIGEST,
                       'scan_digest': SCAN, 'critical': 0, 'high': 0} for name in names}}


class FakeAWS:
    def __init__(self, environment='stage', phase=1):
        self.env, self.phase, self.calls, self.registered = environment, phase, [], {}
        self.cluster = f'arn:aws:ecs:{REGION}:{ACCOUNT}:cluster/nigson-{environment}'
        self.old = {s: f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-{environment}-{s}:1' for s in ['identity', 'commerce', 'experience', 'integration', 'ai']}
        self.current = dict(self.old)
        self.wait_failure = None
        self.high = 0
        self.inactive = False
        self.fail_update = None
        self.fail_receipt = False
        self.payloads = []

    def service(self, name):
        s = name.removeprefix('nigson-' + self.env + '-')
        return {'serviceName': name, 'clusterArn': self.cluster, 'status': 'ACTIVE',
                'desiredCount': 0 if self.inactive else 2, 'runningCount': 2, 'pendingCount': 0,
                'deployments': [{'rolloutState': 'COMPLETED'}], 'taskDefinition': self.current[s],
                'networkConfiguration': {'awsvpcConfiguration': {'subnets': ['subnet-12345678', 'subnet-87654321'], 'assignPublicIp': 'DISABLED'}}}

    def call(self, aws_service, operation, **kw):
        service = aws_service
        self.calls.append((service, operation, copy.deepcopy(kw)))
        if (service, operation) == ('sts', 'get-caller-identity'): return {'Account': ACCOUNT}
        if operation == 'describe-images': return {'imageDetails': [{'imageDigest': kw['image_ids'][0]['imageDigest']}]}
        if operation == 'describe-image-scan-findings': return {'imageId': {'imageDigest': SCAN}, 'imageScanStatus': {'status': 'COMPLETE'}, 'imageScanFindings': {'findingSeverityCounts': {'HIGH': self.high}}}
        if operation == 'describe-services': return {'services': [self.service(s) for s in kw['services']], 'failures': []}
        if operation == 'describe-task-definition':
            family = kw['task_definition'].split('/')[-1].split(':')[0]
            migration = '-migration-BP' in family
            owner = family.removeprefix('nigson-' + self.env + '-').split('-migration-BP')[0]
            suffix = '-migration' if migration else ''
            env = [{'name': 'APP_ENV', 'value': self.env}]
            if migration: env += [{'name': 'MIGRATION_OWNER', 'value': owner}, {'name': 'MIGRATION_RELEASE', 'value': 'BP' + str(self.phase)}]
            elif owner != 'identity': env.append({'name': 'NIGSON_OIDC_ISSUER', 'value': f'https://auth.{"stage." if self.env == "stage" else ""}nigson.com/realms/nigson-{self.env}'})
            td = {'family': family, 'taskDefinitionArn': kw['task_definition'] if kw['task_definition'].startswith('arn:') else f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/{family}:1',
                  'networkMode': 'awsvpc', 'requiresCompatibilities': ['FARGATE'], 'cpu': '1024', 'memory': '2048',
                  'executionRoleArn': f'arn:aws:iam::{ACCOUNT}:role/nigson-{self.env}-{owner}{suffix}-execution',
                  'taskRoleArn': f'arn:aws:iam::{ACCOUNT}:role/nigson-{self.env}-{owner}{suffix}-task',
                  'runtimePlatform': {'operatingSystemFamily': 'LINUX', 'cpuArchitecture': 'X86_64'},
                  'containerDefinitions': [{'name': 'owner-migration' if migration else ('keycloak' if owner == 'identity' else owner),
                                           'image': 'old-image', 'environment': env,
                                           'secrets': [{'name': 'PASSWORD', 'valueFrom': 'arn:aws:secretsmanager:unchanged'}],
                                           'healthCheck': {'command': ['CMD', 'probe']}, 'readonlyRootFilesystem': True}]}
            return {'taskDefinition': td, 'tags': []}
        if operation == 'describe-subnets': return {'Subnets': [{'SubnetId': s, 'VpcId': 'vpc-12345678'} for s in kw['subnet_ids']]}
        if operation == 'describe-security-groups': return {'SecurityGroups': [{'GroupId': 'sg-12345678', 'VpcId': 'vpc-12345678'}]}
        if operation == 'register-task-definition':
            body = json.loads(Path(kw['cli_input_json'].removeprefix('file://')).read_text())
            self.payloads.append(body)
            arn = f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/{body["family"]}:2'
            self.registered[body['family']] = arn
            return {'taskDefinition': {'taskDefinitionArn': arn}}
        if operation == 'run-task': return {'tasks': [{'taskArn': f'arn:aws:ecs:{REGION}:{ACCOUNT}:task/nigson-{self.env}/abcdef1234'}], 'failures': []}
        if operation == 'describe-tasks': return {'tasks': [{'lastStatus': 'STOPPED', 'containers': [{'name': 'owner-migration', 'exitCode': 1 if self.fail_receipt else 0}]}]}
        if operation == 'update-service':
            owner = kw['service'].removeprefix('nigson-' + self.env + '-')
            if self.fail_update == owner and kw['task_definition'].endswith(':2'):
                self.current[owner] = kw['task_definition']
                raise RuntimeError('Uncertain update response')
            self.current[owner] = kw['task_definition']
            return {}
        raise AssertionError((service, operation))

    def wait(self, waiter, **kw):
        self.calls.append(('wait', waiter, copy.deepcopy(kw)))
        if self.wait_failure == waiter: raise RuntimeError('Unconfirmed waiter')


class LatestBackendTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.work = Path(self.tmp.name) / 'deploy'

    def run_release(self, aws=None, value=None):
        value = value or release(); aws = aws or FakeAWS()
        checked = D.validate_release(value, value['environment'], ACCOUNT, REGION, COMMIT, '123', '1')
        deploy = D.Deployer(checked, aws, self.work)
        result = deploy.run()
        return deploy, aws, result

    def test_complete_cohort_migrates_before_rollout_and_aligns_architecture(self):
        dep, aws, result = self.run_release()
        self.assertEqual(result['status'], 'SUCCEEDED')
        self.assertEqual(len([c for c in aws.calls if c[1] == 'run-task']), 3)
        last_migration = max(i for i,c in enumerate(aws.calls) if c[1] == 'describe-tasks')
        first_rollout = next(i for i,c in enumerate(aws.calls) if c[1] == 'update-service')
        self.assertLess(last_migration, first_rollout)
        for body in aws.payloads:
            self.assertEqual(body['runtimePlatform']['cpuArchitecture'], 'ARM64')
            self.assertEqual(body['containerDefinitions'][0]['secrets'][0]['valueFrom'], 'arn:aws:secretsmanager:unchanged')
            self.assertTrue(body['containerDefinitions'][0]['readonlyRootFilesystem'])
        saved=(self.work/'deployment.json').read_text()
        self.assertNotIn('PASSWORD', saved)
        self.assertEqual((self.work/'deployment.json').stat().st_mode & 0o777, 0o600)
        self.assertEqual(aws.calls[first_rollout][2]['service'], 'nigson-stage-identity')

    def test_latest_approved_template_config_is_used_and_running_revision_is_retained(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service, operation, **kw):
            result=original(aws_service, operation, **kw)
            if operation=='describe-task-definition' and kw['task_definition']=='nigson-stage-commerce':
                result['taskDefinition']['taskDefinitionArn']=result['taskDefinition']['taskDefinitionArn'].rsplit(':',1)[0]+':7'
                result['taskDefinition']['containerDefinitions'][0]['environment'].append({'name':'CONFIG_REVISION','value':'approved-new-template'})
            return result
        aws.call=call
        dep,aws,result=self.run_release(aws)
        payload=next(p for p in aws.payloads if p['family']=='nigson-stage-commerce')
        self.assertIn({'name':'CONFIG_REVISION','value':'approved-new-template'},payload['containerDefinitions'][0]['environment'])
        self.assertEqual(result['previous_task_definitions']['commerce'],aws.old['commerce'])

    def test_missing_problem_type_base_is_derived_from_the_provisioned_issuer(self):
        dep,aws,result=self.run_release()
        for family in ['nigson-stage-commerce','nigson-stage-experience','nigson-stage-integration']:
            payload=next(p for p in aws.payloads if p['family']==family)
            values={v['name']:v['value'] for v in payload['containerDefinitions'][0]['environment']}
            self.assertEqual(values['NIGSON_PROBLEM_TYPE_BASE'],'https://api.stage.nigson.com/problems')

    def test_existing_problem_type_base_is_not_duplicated_or_overridden(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service, operation, **kw):
            result=original(aws_service, operation, **kw)
            if operation=='describe-task-definition' and kw['task_definition']=='nigson-stage-commerce':
                result['taskDefinition']['containerDefinitions'][0]['environment'].append({'name':'NIGSON_PROBLEM_TYPE_BASE','value':'https://problems.stage.nigson.com/base'})
            return result
        aws.call=call
        dep,aws,result=self.run_release(aws)
        payload=next(p for p in aws.payloads if p['family']=='nigson-stage-commerce')
        bases=[v for v in payload['containerDefinitions'][0]['environment'] if v['name']=='NIGSON_PROBLEM_TYPE_BASE']
        self.assertEqual(bases,[{'name':'NIGSON_PROBLEM_TYPE_BASE','value':'https://problems.stage.nigson.com/base'}])

    def test_production_derives_the_apex_api_problem_base(self):
        dep,aws,result=self.run_release(FakeAWS('prod'),release('prod'))
        payload=next(p for p in aws.payloads if p['family']=='nigson-prod-commerce')
        values={v['name']:v['value'] for v in payload['containerDefinitions'][0]['environment']}
        self.assertEqual(values['NIGSON_PROBLEM_TYPE_BASE'],'https://api.nigson.com/problems')

    def test_unusable_issuer_cannot_derive_a_problem_type_base(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service, operation, **kw):
            result=original(aws_service, operation, **kw)
            if operation=='describe-task-definition' and kw['task_definition']=='nigson-stage-commerce':
                result['taskDefinition']['containerDefinitions'][0]['environment']=[v for v in result['taskDefinition']['containerDefinitions'][0]['environment'] if v['name']!='NIGSON_OIDC_ISSUER']
            return result
        aws.call=call
        with self.assertRaisesRegex(ValueError,'problem-type base'):
            self.run_release(aws)

    def test_wrong_environment_and_incomplete_or_unqualified_receipts_are_refused(self):
        for update in [{'environment':'prod'}, {'account_id':'999999999999'}, {'source_commit':'b'*40}, {'source_run_id':'999'}]:
            r=release();r.update(update)
            with self.subTest(update=update), self.assertRaises(ValueError): D.validate_release(r,'stage',ACCOUNT,REGION,COMMIT,'123','1')
        r=release();del r['components']['migration']
        with self.assertRaises(ValueError):D.validate_release(r,'stage',ACCOUNT,REGION,COMMIT,'123','1')
        r=release();r['components']['commerce']['high']=1
        with self.assertRaises(ValueError):D.validate_release(r,'stage',ACCOUNT,REGION,COMMIT,'123','1')

    def test_fresh_vulnerability_findings_block_all_mutations(self):
        aws=FakeAWS();aws.high=1
        with self.assertRaisesRegex(ValueError,'scan blocks'):self.run_release(aws)
        self.assertFalse(any(c[1] in {'register-task-definition','run-task','update-service'} for c in aws.calls))

    def test_missing_runtime_activation_fails_before_registration(self):
        aws=FakeAWS();aws.inactive=True
        with self.assertRaisesRegex(ValueError,'activation'):self.run_release(aws)
        self.assertFalse(any(c[1]=='register-task-definition' for c in aws.calls))

    def test_foundation_only_installation_reports_missing_services_and_saves_safe_receipt(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service, operation, **kw):
            if operation=='describe-services':
                return {'services': [], 'failures': [{'arn': 'do-not-copy-provider-response', 'reason': 'MISSING'}]}
            return original(aws_service, operation, **kw)
        aws.call=call
        with self.assertRaisesRegex(ValueError,'Missing services: nigson-stage-identity') as error:
            self.run_release(aws)
        self.assertIn('rerunning its apply does not create runtime services',str(error.exception))
        saved=(self.work/'deployment.json').read_text()
        record=json.loads(saved)
        self.assertEqual(record['status'],'PREFLIGHT_BLOCKED')
        self.assertEqual(record['service_readiness'],dict.fromkeys(['identity','commerce','experience','integration'],'MISSING'))
        self.assertNotIn('do-not-copy-provider-response',saved)
        self.assertFalse(any(c[1] in {'register-task-definition','run-task','update-service'} for c in aws.calls))

    def test_scaled_to_zero_preflight_keeps_diagnostic_artifact(self):
        aws=FakeAWS();aws.inactive=True
        with self.assertRaisesRegex(ValueError,'activation'):self.run_release(aws)
        record=json.loads((self.work/'deployment.json').read_text())
        self.assertEqual(record['status'],'PREFLIGHT_BLOCKED')
        self.assertTrue(all(value=='SCALED_TO_ZERO' for value in record['service_readiness'].values()))

    def test_wrong_account_stops_before_any_other_aws_access(self):
        aws=FakeAWS();original=aws.call
        aws.call=lambda service,operation,**kw: {'Account':'999999999999'} if service=='sts' else original(service,operation,**kw)
        with self.assertRaisesRegex(ValueError,'identity'):self.run_release(aws)
        self.assertEqual(aws.calls,[])

    def test_migration_wait_timeout_preserves_unknown_without_retry_or_rollout(self):
        aws=FakeAWS();aws.wait_failure='tasks-stopped'
        with self.assertRaises(RuntimeError):self.run_release(aws)
        self.assertEqual(len([c for c in aws.calls if c[1]=='run-task']),1)
        self.assertFalse(any(c[1]=='update-service' for c in aws.calls))
        record=json.loads((self.work/'deployment.json').read_text())
        self.assertEqual(record['migration_tasks']['commerce']['status'],'UNKNOWN')

    def test_migration_failure_records_exit_and_exact_private_log_location(self):
        aws=FakeAWS();aws.fail_receipt=True
        with self.assertRaisesRegex(RuntimeError,'CloudWatch log group: /nigson/stage/owner-migrations'):
            self.run_release(aws)
        receipt=json.loads((self.work/'deployment.json').read_text())['migration_tasks']['commerce']
        self.assertEqual(receipt['exit_code'],1)
        self.assertEqual(receipt['log_stream'],'commerce/owner-migration/'+receipt['task_arn'].rsplit('/',1)[1])
        self.assertFalse(any(c[1]=='update-service' for c in aws.calls))

    def test_missing_migration_exit_remains_unknown_without_retry(self):
        aws=FakeAWS();original=aws.call
        def call(service,operation,**kwargs):
            result=original(service,operation,**kwargs)
            if operation=='describe-tasks':result['tasks'][0]['containers'][0].pop('exitCode')
            return result
        aws.call=call
        with self.assertRaisesRegex(RuntimeError,'exit status is UNKNOWN'):self.run_release(aws)
        receipt=json.loads((self.work/'deployment.json').read_text())['migration_tasks']['commerce']
        self.assertEqual(receipt['status'],'UNKNOWN')
        self.assertNotIn('exit_code',receipt)
        self.assertEqual(len([c for c in aws.calls if c[1]=='run-task']),1)
        self.assertFalse(any(c[1]=='update-service' for c in aws.calls))

    def test_health_failure_distinguishes_revision_mismatch_from_unhealthy_counts(self):
        for mismatch in ['revision','counts']:
            aws=FakeAWS();original=aws.call
            def call(service,operation,**kwargs):
                result=original(service,operation,**kwargs)
                if operation=='describe-services':
                    for state in result.get('services',[]):
                        if mismatch=='revision':state['taskDefinition']=f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-stage-identity:99'
                        else:state['runningCount']=0;state['pendingCount']=1
                        state['events']=[{'message':'private-value'}]
                return result
            aws.call=call
            deploy=D.Deployer(release(),aws,self.work/mismatch)
            definition=f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-stage-identity:1'
            with self.subTest(mismatch=mismatch),self.assertRaises(RuntimeError) as caught:
                deploy.stable('identity',definition)
            expected='candidate_revision_matches' if mismatch=='revision' else 'running_count_matches'
            self.assertIn(expected,str(caught.exception))
            saved=(self.work/mismatch/'deployment.json').read_text()
            self.assertNotIn('private-value',saved)
            self.assertIn('service_checks',saved)

    def test_stable_waits_for_rollout_completion_after_count_waiter(self):
        aws=FakeAWS();original=aws.call;reads=[]
        def call(aws_service,operation,**kwargs):
            result=original(aws_service,operation,**kwargs)
            if operation=='describe-services':
                reads.append(1)
                result['services'][0]['deployments'][0]['rolloutState']='IN_PROGRESS' if len(reads)==1 else 'COMPLETED'
            return result
        aws.call=call
        deploy=D.Deployer(release(),aws,self.work)
        with patch.object(D.time,'sleep') as sleep:
            deploy.stable('identity',aws.current['identity'])
        sleep.assert_called_once_with(15)
        self.assertEqual(len(reads),2)
        self.assertFalse(any(c[1]=='update-service' for c in aws.calls))

    def test_failed_rollout_is_not_retried_even_when_counts_match(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service,operation,**kwargs):
            result=original(aws_service,operation,**kwargs)
            if operation=='describe-services':result['services'][0]['deployments'][0]['rolloutState']='FAILED'
            return result
        aws.call=call;deploy=D.Deployer(release(),aws,self.work)
        with patch.object(D.time,'sleep') as sleep,self.assertRaisesRegex(RuntimeError,'rollout=FAILED'):
            deploy.stable('identity',aws.current['identity'])
        sleep.assert_not_called()

    def test_rollout_observation_has_a_bound_and_missing_state_never_passes(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service,operation,**kwargs):
            result=original(aws_service,operation,**kwargs)
            if operation=='describe-services':result['services'][0]['deployments'][0].pop('rolloutState')
            return result
        aws.call=call;deploy=D.Deployer(release(),aws,self.work)
        with patch.object(D.time,'sleep') as sleep,self.assertRaisesRegex(RuntimeError,'rollout=MISSING'):
            deploy.stable('identity',aws.current['identity'])
        self.assertEqual(sleep.call_count,40)
        self.assertEqual(len([c for c in aws.calls if c[1]=='describe-services']),41)
        self.assertFalse(any(c[1]=='update-service' for c in aws.calls))

    def test_in_progress_replacement_after_initial_stability_is_observed(self):
        aws=FakeAWS();original=aws.call;reads=[]
        def call(aws_service,operation,**kwargs):
            result=original(aws_service,operation,**kwargs)
            if operation=='describe-services':
                reads.append(1);state=result['services'][0]
                state['deployments'][0]['rolloutState']='COMPLETED' if len(reads)==3 else 'IN_PROGRESS'
                if len(reads)==2:state.update(runningCount=0,pendingCount=1)
            return result
        aws.call=call;deploy=D.Deployer(release(),aws,self.work)
        with patch.object(D.time,'sleep') as sleep:deploy.stable('commerce',aws.current['commerce'])
        self.assertEqual(sleep.call_count,2)
        self.assertEqual(len(reads),3)
        self.assertFalse(any(call[1]=='update-service' for call in aws.calls))

    def test_task_replacements_cannot_extend_deadline_or_pass_unhealthy(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service,operation,**kwargs):
            result=original(aws_service,operation,**kwargs)
            if operation=='describe-services':
                state=result['services'][0];state.update(runningCount=0,pendingCount=1)
                state['deployments'][0]['rolloutState']='IN_PROGRESS'
            return result
        aws.call=call;deploy=D.Deployer(release(),aws,self.work)
        with patch.object(D.time,'sleep') as sleep,self.assertRaisesRegex(RuntimeError,'rollout=IN_PROGRESS'):
            deploy.stable('commerce',aws.current['commerce'])
        self.assertEqual(sleep.call_count,40)
        self.assertFalse(any(call[1]=='update-service' for call in aws.calls))
        record=json.loads((self.work/'deployment.json').read_text())
        self.assertEqual(record['service_checks']['commerce']['counts']['pendingCount'],1)

    def test_failed_migration_never_rolls_out_services(self):
        aws=FakeAWS();aws.fail_receipt=True
        with self.assertRaises(RuntimeError):self.run_release(aws)
        self.assertFalse(any(c[1]=='update-service' for c in aws.calls))

    def test_uncertain_service_update_rolls_back_attempted_app_services(self):
        aws=FakeAWS();aws.fail_update='experience'
        with self.assertRaises(RuntimeError):self.run_release(aws)
        self.assertEqual(aws.current['commerce'],aws.old['commerce'])
        self.assertEqual(aws.current['experience'],aws.old['experience'])
        record=json.loads((self.work/'deployment.json').read_text())
        self.assertEqual(record['rollback']['commerce'],'SUCCEEDED')
        self.assertIn('MANUAL_SCHEMA',record['rollback']['identity'])

    def test_identity_failure_does_not_blindly_reverse_identity_database_upgrade(self):
        aws=FakeAWS();aws.fail_update='identity'
        with self.assertRaises(RuntimeError):self.run_release(aws)
        self.assertEqual(len([c for c in aws.calls if c[1]=='update-service']),1)
        self.assertIn('MANUAL_SCHEMA',json.loads((self.work/'deployment.json').read_text())['rollback']['identity'])

    def test_circuit_breaker_returning_to_old_revision_is_a_failed_release(self):
        aws=FakeAWS();original=aws.wait
        def wait(waiter, **kw):
            original(waiter, **kw)
            if waiter=='services-stable' and kw['services']==['nigson-stage-commerce']:
                aws.current['commerce']=aws.old['commerce']
        aws.wait=wait
        with self.assertRaisesRegex(RuntimeError,'candidate revision'):self.run_release(aws)
        record=json.loads((self.work/'deployment.json').read_text())
        self.assertEqual(record['status'],'FAILED')
        self.assertEqual(record['rollback']['commerce'],'SUCCEEDED')

    def test_cross_environment_task_roles_fail_before_any_mutation(self):
        aws=FakeAWS();original=aws.call
        def call(aws_service, operation, **kw):
            result=original(aws_service, operation, **kw)
            if operation=='describe-task-definition':
                result['taskDefinition']['taskRoleArn']=result['taskDefinition']['taskRoleArn'].replace('-stage-','-prod-')
            return result
        aws.call=call
        with self.assertRaisesRegex(ValueError,'task role'):self.run_release(aws)
        self.assertFalse(any(c[1] in {'register-task-definition','run-task','update-service'} for c in aws.calls))

    def test_repeated_release_reuses_migration_revision_and_client_token(self):
        tokens=[]
        for index in range(2):
            aws=FakeAWS();original=aws.call
            def call(aws_service, operation, **kw):
                result=original(aws_service, operation, **kw)
                if operation=='describe-task-definition' and '-migration-BP' in kw['task_definition']:
                    result['taskDefinition']['containerDefinitions'][0]['image']=release()['components']['migration']['image']
                    result['taskDefinition']['runtimePlatform']['cpuArchitecture']='ARM64'
                return result
            aws.call=call
            self.work=Path(self.tmp.name)/str(index)
            self.run_release(aws)
            self.assertFalse(any('-migration-' in p['family'] for p in aws.payloads))
            tokens.append([c[2]['client_token'] for c in aws.calls if c[1]=='run-task'])
        self.assertEqual(tokens[0],tokens[1])

    def test_production_and_ai_use_the_selected_environment(self):
        dep,aws,result=self.run_release(FakeAWS('prod',5),release('prod',5))
        self.assertEqual(len(result['migration_tasks']),4)
        self.assertEqual(len([c for c in aws.calls if c[1]=='update-service']),5)
        self.assertTrue(all('/nigson/prod/' in c['image'] for b in aws.payloads for c in b['containerDefinitions']))

    def test_false_scan_counts_are_not_a_pass(self):
        r=release();r['components']['commerce']['critical']=False
        with self.assertRaises(ValueError):D.validate_release(r,'stage',ACCOUNT,REGION,COMMIT,'123','1')

    def test_aws_cli_boolean_switches_are_not_serialized_as_strings(self):
        with patch.dict(os.environ,{'AWS_REGION':REGION}),patch.object(D.subprocess,'run') as run:
            run.return_value.returncode=0;run.return_value.stdout='{}'
            D.AWS().call('ecs','update-service',force_new_deployment=True)
            args=run.call_args.args[0]
            self.assertIn('--force-new-deployment',args);self.assertNotIn('True',args)


class SelectionTests(unittest.TestCase):
    def test_latest_successful_environment_cohort_uses_exact_attempt_artifact(self):
        calls=[]
        def get(path):
            calls.append(path)
            if '/artifacts?' not in path:
                return {'workflow_runs':[{'id':124,'head_sha':'b'*40,'run_attempt':1,'status':'completed','conclusion':'success','head_branch':'main','event':'workflow_dispatch'},
                                         {'id':123,'head_sha':COMMIT,'run_attempt':2,'status':'completed','conclusion':'success','head_branch':'main','event':'workflow_dispatch'}]}
            if '/124/' in path:return {'artifacts':[{'id':10,'name':'backend-release-prod-'+'b'*40+'-1','expired':False}]}
            return {'artifacts':[{'id':11,'name':f'backend-release-stage-{COMMIT}-1','expired':False},
                                  {'id':12,'name':f'backend-release-stage-{COMMIT}-2','expired':False}]}
        result=S.select_release(get,'stage','main')
        self.assertEqual(result,{'artifact_id':'12','run_id':'123','source_commit':COMMIT,'source_run_attempt':'2'})

    def test_no_successful_complete_release_fails_without_a_latest_tag_fallback(self):
        with self.assertRaisesRegex(ValueError,'No complete'):S.select_release(lambda path:{'workflow_runs':[]},'stage','main')

    def test_expired_newest_matching_artifact_is_not_replaced_by_an_older_release(self):
        def get(path):
            if '/artifacts?' not in path:return {'workflow_runs':[{'id':123,'head_sha':COMMIT,'status':'completed','conclusion':'success','head_branch':'main','event':'workflow_dispatch'}]}
            return {'artifacts':[{'id':12,'name':f'backend-release-stage-{COMMIT}-1','expired':True}]}
        with self.assertRaisesRegex(ValueError,'expired'):S.select_release(get,'stage','main')


class OperationsReleaseTests(unittest.TestCase):
    def test_v2_receipt_requires_a_qualified_identity_operations_image(self):
        value=release();value['schema_version']=2
        with self.assertRaisesRegex(ValueError,'operations image'):
            D.validate_release(value,'stage',ACCOUNT,REGION,COMMIT,'123','1')
        value['components']['operations']=dict(value['components']['identity'])
        self.assertEqual(D.validate_release(value,'stage',ACCOUNT,REGION,COMMIT,'123','1'),value)
        value['components']['operations']['high']=1
        with self.assertRaisesRegex(ValueError,'Unqualified'):
            D.validate_release(value,'stage',ACCOUNT,REGION,COMMIT,'123','1')

    @staticmethod
    def publication(run_id, commit=COMMIT):
        return {'id':run_id,'head_sha':commit,'run_attempt':1,'status':'completed','conclusion':'success','head_branch':'main','event':'workflow_dispatch'}

    def test_runtime_selection_skips_legacy_cohort_and_pins_latest_compatible_artifact(self):
        def get(path):
            if '/artifacts?' not in path:
                return {'workflow_runs':[self.publication(124,'b'*40),self.publication(123)]}
            if '/124/' in path:return {'artifacts':[{'id':21,'name':f'backend-release-stage-{"b"*40}-1','expired':False}]}
            return {'artifacts':[{'id':22,'name':f'backend-release-v2-stage-{COMMIT}-1','expired':False}]}
        self.assertEqual(S.select_release(get,'stage','main',require_operations=True)['artifact_id'],'22')
        self.assertEqual(S.select_release(get,'stage','main')['artifact_id'],'21')

    def test_legacy_only_publication_explains_new_successful_build_is_required(self):
        def get(path):
            if '/artifacts?' not in path:return {'workflow_runs':[self.publication(123)]}
            return {'artifacts':[{'id':22,'name':f'backend-release-stage-{COMMIT}-1','expired':False}]}
        with self.assertRaisesRegex(ValueError,'Run Backend — Build and Publish Images on the current default branch'):
            S.select_release(get,'stage','main',require_operations=True)

    def test_expired_v2_artifact_is_not_replaced_by_a_legacy_cohort(self):
        def get(path):
            if '/artifacts?' not in path:return {'workflow_runs':[self.publication(123)]}
            return {'artifacts':[{'id':22,'name':f'backend-release-v2-stage-{COMMIT}-1','expired':True},
                                  {'id':21,'name':f'backend-release-stage-{COMMIT}-1','expired':False}]}
        with self.assertRaisesRegex(ValueError,'expired'):
            S.select_release(get,'stage','main',require_operations=True)

    def test_v2_is_preferred_when_both_artifact_versions_exist_on_one_run(self):
        def get(path):
            if '/artifacts?' not in path:return {'workflow_runs':[self.publication(123)]}
            return {'artifacts':[{'id':22,'name':f'backend-release-v2-stage-{COMMIT}-1','expired':False},
                                  {'id':21,'name':f'backend-release-stage-{COMMIT}-1','expired':False}]}
        self.assertEqual(S.select_release(get,'stage','main')['artifact_id'],'22')

    def test_pagination_across_direct_and_bootstrap_builds_keeps_global_latest_order(self):
        def get(path):
            if path.startswith('actions/workflows/backend-images-publish.yml/'):
                return {'workflow_runs':[self.publication(i) for i in range(400,300,-1)] if path.endswith('&page=1') else [self.publication(200)]}
            if path.startswith('actions/workflows/backend-aws-infrastructure.yml/'):
                return {'workflow_runs':[self.publication(150)]}
            run_id=int(path.split('/')[2])
            prefix='backend-release-v2' if run_id in {150,200} else 'backend-release'
            return {'artifacts':[{'id':run_id*10,'name':f'{prefix}-stage-{COMMIT}-1','expired':False}]}
        self.assertEqual(S.select_release(get,'stage','main',require_operations=True)['run_id'],'200')


class AWSCommandArgumentTests(unittest.TestCase):
    def test_ecs_exec_disable_uses_cli_custom_negative_flag(self):
        from types import SimpleNamespace
        result=SimpleNamespace(returncode=0,stdout='{}',stderr='')
        with patch.dict(os.environ,{'AWS_REGION':REGION}),patch.object(D.subprocess,'run',return_value=result) as run:
            D.AWS().call('ecs','run-task',enable_execute_command=False,enable_ecs_managed_tags=False)
        args=run.call_args.args[0]
        self.assertIn('--disable-execute-command',args)
        self.assertNotIn('--no-enable-execute-command',args)
        self.assertIn('--no-enable-ecs-managed-tags',args)

    def test_exec_enable_flag_remains_valid(self):
        from types import SimpleNamespace
        with patch.dict(os.environ,{'AWS_REGION':REGION}),patch.object(D.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout='{}',stderr='')) as run:
            D.AWS().call('ecs','run-task',enable_execute_command=True)
        self.assertIn('--enable-execute-command',run.call_args.args[0])

    def test_cli_errors_report_category_without_argument_payloads(self):
        from types import SimpleNamespace
        for stderr,label in [('Unknown options: private-value','CLI_UNKNOWN_OPTION'),
                             ('Parameter validation failed: private-value','CLI_PARAMETER_VALIDATION_FAILED'),
                             ('An error occurred (AccessDeniedException): private-value','AccessDeniedException')]:
            with self.subTest(label=label),patch.dict(os.environ,{'AWS_REGION':REGION}),patch.object(D.subprocess,'run',return_value=SimpleNamespace(returncode=252,stdout='',stderr=stderr)):
                with self.assertRaises(RuntimeError) as caught:D.AWS().call('ecs','run-task',enable_execute_command=False)
                self.assertIn(label,str(caught.exception))
                self.assertNotIn('private-value',str(caught.exception))

class StoppedServiceRecoveryTests(unittest.TestCase):
    def aws(self, *, running=0, pending=0, deployments=1, rollout='IN_PROGRESS', owner='commerce'):
        aws=FakeAWS();original=aws.service
        def service(name):
            state=original(name)
            if name=='nigson-stage-'+owner and aws.current[owner]==aws.old[owner]:
                state.update(runningCount=running,pendingCount=pending)
                state['deployments']=[{'rolloutState':rollout,'taskDefinition':state['taskDefinition']}] * deployments
            return state
        aws.service=service
        return aws

    def test_explicit_recovery_can_deploy_repair_release(self):
        with tempfile.TemporaryDirectory() as directory:
            aws=self.aws();deploy=D.Deployer(release(),aws,Path(directory)/'deploy',recover_service='commerce')
            result=deploy.run()
            self.assertEqual(result['status'],'SUCCEEDED')
            self.assertIn('commerce',result['recovery'])
            self.assertTrue(aws.current['commerce'].endswith(':2'))

    def test_normal_deploy_still_blocks_and_recovery_cannot_interrupt_live_tasks(self):
        for choice,running,pending,deployments,owner in [('none',0,0,1,'commerce'),('commerce',1,0,1,'commerce'),
                ('commerce',0,1,1,'commerce'),('commerce',0,0,2,'commerce'),('commerce',0,0,1,'experience')]:
            with self.subTest(choice=choice,running=running,pending=pending,owner=owner),tempfile.TemporaryDirectory() as directory:
                aws=self.aws(running=running,pending=pending,deployments=deployments,owner=owner)
                deploy=D.Deployer(release(),aws,Path(directory)/'deploy',recover_service=choice)
                with self.assertRaisesRegex(ValueError,'existing service rollout'):deploy.run()
                self.assertFalse(any(call[1] in {'run-task','update-service','register-task-definition'} for call in aws.calls))

    def test_recovery_never_automatically_redeploys_unhealthy_previous_revision(self):
        with tempfile.TemporaryDirectory() as directory:
            aws=self.aws(rollout='FAILED');aws.fail_update='commerce'
            deploy=D.Deployer(release(),aws,Path(directory)/'deploy',recover_service='commerce')
            with self.assertRaises(RuntimeError):deploy.run()
            self.assertEqual(deploy.record['rollback']['commerce'],'UNHEALTHY_PREVIOUS_REVISION_NOT_REDEPLOYED')
            self.assertFalse(any(call[1]=='update-service' and call[2]['service']=='nigson-stage-commerce'
                                 and call[2]['task_definition']==aws.old['commerce'] for call in aws.calls))

    def test_prod_and_identity_recovery_are_rejected_before_aws_access(self):
        for environment,service in [('prod','commerce'),('stage','identity')]:
            with self.subTest(environment=environment,service=service),tempfile.TemporaryDirectory() as directory:
                aws=FakeAWS(environment)
                with self.assertRaises(ValueError):D.Deployer(release(environment),aws,Path(directory)/'deploy',recover_service=service)
                self.assertEqual(aws.calls,[])


class MultipleStoppedBackendsRecoveryTests(unittest.TestCase):
    def aws(self, blocked=None):
        aws=FakeAWS();original=aws.service
        def service(name):
            state=original(name);owner=name.removeprefix('nigson-stage-')
            if owner in {'commerce','experience','integration'} and aws.current[owner]==aws.old[owner]:
                state.update(runningCount=0,pendingCount=1 if owner==blocked else 0)
                state['deployments']=[{'rolloutState':'IN_PROGRESS','taskDefinition':state['taskDefinition']}]
            return state
        aws.service=service
        return aws

    def test_all_stopped_backends_can_recover_as_one_qualified_release(self):
        with tempfile.TemporaryDirectory() as directory:
            aws=self.aws();deploy=D.Deployer(release(),aws,Path(directory)/'deploy',recover_service='all-stopped-backends')
            result=deploy.run()
            self.assertEqual(result['status'],'SUCCEEDED')
            self.assertEqual(set(result['recovery']),{'commerce','experience','integration'})

    def test_any_pending_backend_stops_entire_cohort_before_mutations(self):
        with tempfile.TemporaryDirectory() as directory:
            aws=self.aws(blocked='experience');deploy=D.Deployer(release(),aws,Path(directory)/'deploy',recover_service='all-stopped-backends')
            with self.assertRaisesRegex(ValueError,'experience.*pendingCount=1'):deploy.run()
            self.assertFalse(any(call[1] in {'run-task','update-service','register-task-definition'} for call in aws.calls))

    def test_all_unselected_unhealthy_backends_are_reported_at_once(self):
        with tempfile.TemporaryDirectory() as directory:
            aws=self.aws();deploy=D.Deployer(release(),aws,Path(directory)/'deploy',recover_service='commerce')
            with self.assertRaises(ValueError) as caught:deploy.run()
            self.assertIn('experience (',str(caught.exception))
            self.assertIn('integration (',str(caught.exception))
            self.assertFalse(any(call[1]=='update-service' for call in aws.calls))

    def test_all_backend_recovery_cannot_be_enabled_for_production(self):
        with tempfile.TemporaryDirectory() as directory:
            aws=FakeAWS('prod')
            with self.assertRaises(ValueError):D.Deployer(release('prod'),aws,Path(directory)/'deploy',recover_service='all-stopped-backends')
            self.assertEqual(aws.calls,[])
