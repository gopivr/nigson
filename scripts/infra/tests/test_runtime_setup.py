"""Offline first-deployment ordering and fail-closed checks; no AWS credentials used."""
import copy
import importlib.util
import json
import re
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from test_latest_backend import FakeAWS, release as base_release, ACCOUNT, REGION

def release():
    value=base_release();value["components"]["operations"]=dict(value["components"]["identity"]);return value

from test_first_account_pipeline import applied_variables
ROOT=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location('runtime_setup',ROOT/'scripts/infra/setup-first-account-runtime.py')
R=importlib.util.module_from_spec(spec);spec.loader.exec_module(R)


def values():
    return applied_variables(region=REGION,cpu_architecture='X86_64',key_administrator_principal_arn=None)


def configuration():
    return {'application_environment':{owner:{'APP_ENV':'stage','NIGSON_SECURITY_ENABLED':'true','NIGSON_DB_USER':'nigson_'+owner+'_app','NIGSON_OIDC_ISSUER':'https://auth.stage.nigson.com/realms/nigson-stage'} for owner in ['commerce','experience','integration']},
            'application_secret_names':{},'provider_egress':{}}


class Pipeline:
    def __init__(self, root, events, applied=None):
        self.root=Path(root);self.work=self.root/'ci';self.bootstrap=self.work/'bootstrap'
        self.events=events;self.applied=applied or values();self.plans={};self.changes=[]
    def infrastructure(self):
        return {'runtime_task_definitions':{service:f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-stage-{service}:1' for service in ['identity','commerce','experience','integration']},'secret_arns':{'identity':{'database_password':f'arn:aws:secretsmanager:{REGION}:{ACCOUNT}:secret:nigson/stage/identity/database_password-abc','tls_key':'unused-legacy-reference'}},'identity_bootstrap_task_definition':f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-stage-identity-bootstrap:1','identity_security_group_id':'sg-12345678','private_subnet_ids':['subnet-12345678','subnet-87654321'], 'frontend_url':'https://stage.nigson.com','api_url':'https://api.stage.nigson.com','setup_security_group_id':'sg-12345678','setup_task_definitions':{mode:f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-stage-{mode}-setup:1' for mode in ['database','realm']}}
    def prepare_bootstrap(self):self.work.mkdir();self.events.append('prepare')
    def init(self,*args):self.events.append('init')
    def tf(self,root,*args,capture=False):
        if args[0]=='plan':
            merged={}
            for arg in args:
                if arg.startswith('-var-file='):merged.update(json.loads(Path(arg.split('=',1)[1]).read_text()))
            path=next(arg.split('=',1)[1] for arg in args if arg.startswith('-out='))
            self.plans[path]=merged;self.events.append('plan:'+Path(path).stem)
            return ''
        if args[0]=='show':
            if len(args)==2:
                return json.dumps({'values':{'outputs':{'deployment_configuration':{'value':{'schema_version':1,'variables':self.applied}},'infrastructure':{'value':self.infrastructure()}}}})
            return json.dumps({'resource_changes':self.changes,'planned_values':{'outputs':{'deployment_configuration':{'value':{'variables':self.plans[args[2]]}}}}})
        if args[0]=='apply':self.events.append('apply:'+Path(args[-1]).stem);return ''
        if args[0]=='output':
            if args[-1]=='configuration':
                return json.dumps({'expected_account_id':ACCOUNT,'region':REGION,'environment':'stage','domain_name':'nigson.com','zone_name':'stage.nigson.com','zone_id':'Z1234567890','state_bucket':f'nigson-{ACCOUNT}-{REGION}-terraform-state','state_key':'nigson/first-account/stage/terraform.tfstate'})
            if args[-1]=='infrastructure':return json.dumps(self.infrastructure())
            if args[-1]=='migrations':
                return json.dumps({'environment':'stage','region':REGION,'cluster_arn':f'arn:aws:ecs:{REGION}:{ACCOUNT}:cluster/nigson-stage','private_subnet_ids':['subnet-12345678','subnet-87654321'],'security_group_id':'sg-12345678','task_definition_arns':{owner:f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-stage-{owner}-migration-BP1:1' for owner in ['commerce','experience','integration']}})
        raise AssertionError(args)


class AWS(FakeAWS):
    def __init__(self,events):
        super().__init__();self.events=events;self.bootstrap=False;self.empty_secret=False;self.bootstrap_exit=0;self.setup=False
    def call(self,aws_service,operation,**kw):
        self.events.append(operation)
        if operation=='describe-services' and not any(event=='apply:runtime-identity' for event in self.events):
            return {'services':[], 'failures':[{'reason':'MISSING'}]}
        if operation=='list-tasks':return {'taskArns':[]}
        if operation=='describe-secret':return {'VersionIdsToStages':{} if self.empty_secret else {'version':['AWSCURRENT']}}
        if operation=='describe-task-definition' and '-setup:' in kw['task_definition']:
            return {'taskDefinition':{'taskDefinitionArn':kw['task_definition'],'containerDefinitions':[{'name':'runtime-setup','image':release()['components']['operations']['image']}]}}
        if operation=='run-task':
            self.bootstrap='identity-bootstrap' in kw['task_definition'];self.setup='-setup:' in kw['task_definition']
            self.events.append('bootstrap' if self.bootstrap else 'setup' if self.setup else 'migration')
        result=super().call(aws_service,operation,**kw)
        if operation=='describe-task-definition':
            td=result['taskDefinition'];td['runtimePlatform']['cpuArchitecture']='ARM64'
            if '-migration-' in td['family']:td['containerDefinitions'][0]['image']=release()['components']['migration']['image']
            else:
                owner=td['family'].removeprefix('nigson-stage-')
                if owner in release()['components']:td['containerDefinitions'][0]['image']=release()['components'][owner]['image']
        if operation=='describe-tasks' and self.setup:
            result['tasks'][0]['containers']=[{'name':'runtime-setup','exitCode':0}]
        if operation=='describe-tasks' and self.bootstrap:
            result['tasks'][0]['containers']=[{'name':'keycloak','exitCode':self.bootstrap_exit}]
        return result
    def wait(self, waiter, **kw):
        if self.setup:
            self.calls.append(('wait',waiter,kw));return
        return super().wait(waiter,**kw)


class RuntimeSetupTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.events=[];self.aws=AWS(self.events);self.pipeline=Pipeline(self.root,self.events)
        self.config=configuration()
        def derive(applied,infrastructure,selected,aws):
            value=copy.deepcopy(applied);value.update(self.config)
            value.update(publish_task_definitions=True,activate_identity=applied['activate_identity'],activate_applications=False,cpu_architecture='ARM64',
                image_digests={n:v['image'].split('@')[1] for n,v in selected['components'].items() if n!='migration'},migration_image_digest=selected['components']['migration']['image'].split('@')[1])
            return value
        patcher=patch.object(R.defaults,'derive',side_effect=derive);patcher.start();self.addCleanup(patcher.stop)
        patcher=patch.object(R.defaults,'seed_internal');patcher.start();self.addCleanup(patcher.stop)
    def run_setup(self,apply=True,check=None):
        runner=R.RuntimeSetup(self.pipeline,self.aws,release(),apply,realm_check=check or (lambda issuer:self.events.append('realm')))
        runner.run();return runner
    def test_legacy_release_is_refused_before_terraform_initialization(self):
        value=release();del value['components']['operations']
        runner=R.RuntimeSetup(self.pipeline,self.aws,value,False)
        with self.assertRaisesRegex(ValueError,'scan-qualified operations image'):runner.run()
        self.assertEqual(self.events,[])

    def test_templates_migrations_bootstrap_identity_and_app_activation_are_ordered(self):
        runner=self.run_setup()
        self.assertEqual(runner.runner.record['status'],'RUNTIME_ACTIVATED')
        self.assertEqual(self.events.count('migration'),3)
        self.assertEqual(self.events.count('bootstrap'),1)
        positions=[self.events.index(name) for name in ['apply:runtime-templates','migration','bootstrap','apply:runtime-identity','realm','apply:runtime-activation']]
        self.assertEqual(positions,sorted(positions))
        self.assertEqual(self.pipeline.plans[str(self.pipeline.work/'runtime-templates.tfplan')]['frontend_release_id'],'initial')
        self.assertEqual(runner.runner.record['identity_bootstrap']['status'],'SUCCEEDED')
        self.assertEqual(runner.runner.record['identity_bootstrap']['task_definition'].split('/')[-1],'nigson-stage-identity-bootstrap:1')
    def test_plan_is_read_only_and_uses_release_architecture(self):
        runner=self.run_setup(False)
        self.assertEqual(runner.runner.record['status'],'RUNTIME_PLAN_ONLY')
        self.assertFalse(any(x.startswith('apply:') or x in {'run-task','bootstrap','migration'} for x in self.events))
        self.assertEqual(self.pipeline.plans[str(self.pipeline.work/'runtime-activation-preview.tfplan')]['cpu_architecture'],'ARM64')
    def test_unpopulated_secrets_stop_before_migrations_or_service_activation(self):
        self.aws.empty_secret=True
        with self.assertRaisesRegex(ValueError,'Populate these'):self.run_setup()
        self.assertIn('apply:runtime-templates',self.events)
        self.assertNotIn('migration',self.events);self.assertNotIn('apply:runtime-identity',self.events)
    def test_migration_failure_prevents_identity_bootstrap_and_all_activation(self):
        self.aws.fail_receipt=True
        with self.assertRaisesRegex(RuntimeError,'migration failed'):self.run_setup()
        self.assertNotIn('bootstrap',self.events);self.assertNotIn('apply:runtime-identity',self.events)
    def test_migration_timeout_is_unknown_and_not_retried(self):
        self.aws.wait_failure='tasks-stopped'
        with self.assertRaises(RuntimeError):self.run_setup()
        saved=json.loads((self.root/'.build/backend-deploy/deployment.json').read_text())
        self.assertEqual(saved['migration_tasks']['commerce']['status'],'UNKNOWN')
        self.assertEqual(self.events.count('migration'),1);self.assertNotIn('bootstrap',self.events)
    def test_bootstrap_failure_never_activates_identity(self):
        self.aws.bootstrap_exit=1
        with self.assertRaisesRegex(RuntimeError,'bootstrap failed'):self.run_setup()
        self.assertNotIn('apply:runtime-identity',self.events)
    def test_uncertain_bootstrap_launch_is_retained_without_retry_or_activation(self):
        original=self.aws.wait
        def wait(waiter,**kw):
            if self.aws.bootstrap:raise RuntimeError('isolated bootstrap wait timeout')
            return original(waiter,**kw)
        self.aws.wait=wait
        with self.assertRaisesRegex(RuntimeError,'bootstrap wait timeout'):self.run_setup()
        saved=json.loads((self.root/'.build/backend-deploy/deployment.json').read_text())
        self.assertEqual(saved['identity_bootstrap']['status'],'UNKNOWN')
        self.assertEqual(self.events.count('bootstrap'),1)
        self.assertNotIn('apply:runtime-identity',self.events)

    def test_running_identity_node_blocks_offline_bootstrap(self):
        original=self.aws.call
        def call(service,operation,**kw):
            if operation=='list-tasks':return {'taskArns':['isolated-running-node']}
            return original(service,operation,**kw)
        self.aws.call=call
        with self.assertRaisesRegex(ValueError,'nodes are still present'):self.run_setup()
        self.assertNotIn('bootstrap',self.events);self.assertNotIn('apply:runtime-identity',self.events)

    def test_missing_realm_keeps_backend_services_stopped(self):
        def fail(issuer):raise ValueError('realm missing')
        with self.assertRaisesRegex(ValueError,'realm missing'):self.run_setup(check=fail)
        self.assertIn('apply:runtime-identity',self.events);self.assertNotIn('apply:runtime-activation',self.events)
    def test_activation_promotes_exact_applied_revision_without_family_latest_lookup(self):
        original_infrastructure=self.pipeline.infrastructure
        def infrastructure():
            value=original_infrastructure()
            value['runtime_task_definitions']['identity']=f'arn:aws:ecs:{REGION}:{ACCOUNT}:task-definition/nigson-stage-identity:15'
            return value
        self.pipeline.infrastructure=infrastructure
        original=self.aws.call
        def call(aws_service,operation,**kwargs):
            if operation=='describe-task-definition' and not kwargs['task_definition'].startswith('arn:'):
                raise AssertionError('Family-latest lookup must never select a runtime candidate')
            return original(aws_service,operation,**kwargs)
        self.aws.call=call
        self.run_setup()
        promotions=[call for call in self.aws.calls if call[1]=='update-service' and call[2]['service']=='nigson-stage-identity']
        self.assertEqual(len(promotions),1)
        self.assertTrue(promotions[0][2]['task_definition'].endswith('nigson-stage-identity:15'))
        self.assertTrue(self.aws.current['identity'].endswith(':15'))

    def test_matching_revision_is_not_restarted(self):
        self.run_setup()
        self.assertFalse(any(call[1]=='update-service' for call in self.aws.calls))

    def test_mismatched_identity_image_cannot_be_activated(self):
        original=self.aws.call
        def call(aws_service,operation,**kwargs):
            result=original(aws_service,operation,**kwargs)
            if operation=='describe-task-definition' and kwargs['task_definition'].endswith('nigson-stage-identity:1'):
                result['taskDefinition']['containerDefinitions'][0]['image']='wrong-image'
            return result
        self.aws.call=call
        with self.assertRaisesRegex(ValueError,'selected image/architecture'):self.run_setup()
        self.assertFalse(any(call[1]=='update-service' for call in self.aws.calls))
        self.assertNotIn('realm',self.events)

    def test_resuming_partial_identity_does_not_run_bootstrap_again(self):
        applied=values();applied.update(configuration());applied.update(publish_task_definitions=True,activate_identity=True,cpu_architecture='ARM64',image_digests={n:v['image'].split('@')[1] for n,v in release()['components'].items() if n!='migration'},migration_image_digest=release()['components']['migration']['image'].split('@')[1])
        self.pipeline.applied=applied
        self.run_setup()
        self.assertNotIn('bootstrap',self.events)
        self.assertTrue(self.pipeline.plans[str(self.pipeline.work/'runtime-templates.tfplan')]['activate_identity'])
    def test_already_active_runtime_uses_normal_release_workflow(self):
        self.pipeline.applied['activate_applications']=True
        with self.assertRaisesRegex(ValueError,'already activated'):self.run_setup()
        self.assertFalse(any(x.startswith('apply:') for x in self.events))
    def test_phase_or_foundation_override_is_rejected_before_mutation(self):
        for key,value in [('region','eu-west-1'),('frontend_release_id','other'),('product_phase',2)]:
            with self.subTest(key=key):
                baseline=values();resolved=copy.deepcopy(baseline);resolved.update(configuration());resolved[key]=value
                with self.assertRaisesRegex(ValueError,'foundation'):R.validate_inputs(baseline,resolved,release())
    def test_rds_master_or_cross_owner_database_roles_are_not_used_by_apps(self):
        for username in ['postgres','nigson_experience_app']:
            bad=configuration();bad['application_environment']['commerce']['NIGSON_DB_USER']=username
            self.config=bad
            # Isolate each run's persisted receipt/work paths.
            self.pipeline=Pipeline(self.root,self.events)
            if self.pipeline.work.exists():
                import shutil
                shutil.rmtree(self.pipeline.work)
            artifact=self.root/'.build/backend-deploy'
            if artifact.exists():
                import shutil
                shutil.rmtree(artifact)
            with self.assertRaisesRegex(ValueError,'non-privileged database role'):self.run_setup()
        self.assertFalse(any(event.startswith('apply:') for event in self.events))

    def test_secrets_in_reviewed_environment_are_rejected(self):
        bad=configuration();bad['application_environment']['commerce']['PAYSTACK_SECRET_KEY']='isolated-test-key';self.config=bad
        with self.assertRaisesRegex(ValueError,'Secret values'):self.run_setup()
        self.assertFalse(any(x.startswith('apply:') for x in self.events))
    def test_foundation_network_drift_requires_foundation_apply_not_a_runtime_exception(self):
        for kind in ['egress','ingress']:
            for actions in [['create'],['update'],['delete','create']]:
                address='aws_vpc_security_group_'+kind+'_rule.owner_database["commerce"]'
                change={'address':address,'type':'aws_vpc_security_group_'+kind+'_rule','change':{'actions':actions}}
                with self.subTest(kind=kind,actions=actions),self.assertRaises(ValueError) as error:
                    R.guard_plan({'resource_changes':[change]})
                message=str(error.exception)
                self.assertIn('foundation network reconciliation',message)
                self.assertIn('actions: '+'/'.join(actions),message)
                self.assertIn('action apply',message)
        R.guard_plan({'resource_changes':[{'address':address,'type':change['type'],'change':{'actions':['no-op']}}]})

    def test_plan_guard_denies_deletions_and_database_changes(self):
        for address,kind,actions in [('module.compute.aws_ecs_service.service["commerce"]','aws_ecs_service',['delete','create']),('module.identity.aws_db_instance.identity','aws_db_instance',['update']),('module.frontend.aws_cloudfront_distribution.frontend','aws_cloudfront_distribution',['update'])]:
            with self.subTest(address=address),self.assertRaises(ValueError):
                R.guard_plan({'resource_changes':[{'address':address,'type':kind,'change':{'actions':actions}}]})
    def test_secret_metadata_is_checked_without_reading_values_and_legacy_tls_is_ignored(self):
        self.run_setup()
        self.assertNotIn('get-secret-value',self.events)
        self.assertEqual(self.events.count('describe-secret'),1)


def conflicting_egress_owners(source):
    groups={name:body for name,body in re.findall(r'^resource "aws_security_group" "([^\"]+)" \{\n(.*?)^\}',source,re.MULTILINE|re.DOTALL)}
    targets=set()
    for body in re.findall(r'^resource "aws_vpc_security_group_egress_rule" "[^\"]+" \{\n(.*?)^\}',source,re.MULTILINE|re.DOTALL):
        targets.update(re.findall(r'^\s*security_group_id\s*=\s*aws_security_group\.([A-Za-z0-9_]+)',body,re.MULTILINE))
    return {name for name in targets if name in groups and re.search(r'^\s*egress\s*(?:=|\{)',groups[name],re.MULTILINE)}


class EgressOwnershipTests(unittest.TestCase):
    def test_static_configuration_cannot_clear_standalone_outbound_rules(self):
        for path in (ROOT/'infrastructure/terraform/aws/modules').glob('*/main.tf'):
            with self.subTest(module=path.parent.name):
                self.assertEqual(conflicting_egress_owners(path.read_text()),set(),
                    'Inline egress must not compete with standalone outbound rule resources')

    def test_empty_inline_policy_is_detected_but_unmanaged_egress_is_allowed(self):
        source='resource "aws_security_group" "task" {\n  egress = []\n}\nresource "aws_vpc_security_group_egress_rule" "database" {\n  security_group_id = aws_security_group.task.id\n}\n'
        self.assertEqual(conflicting_egress_owners(source),{'task'})
        self.assertEqual(conflicting_egress_owners(source.replace('  egress = []\n','')),set())

    def test_referenced_destination_group_does_not_own_the_outbound_rule(self):
        source='resource "aws_security_group" "database" {\n  egress = []\n}\nresource "aws_vpc_security_group_egress_rule" "database" {\n  security_group_id = var.task_group\n  referenced_security_group_id = aws_security_group.database.id\n}\n'
        self.assertEqual(conflicting_egress_owners(source),set())


class MissingDatabaseRuleRepairTests(unittest.TestCase):
    def plan(self, owner='commerce', phase=1):
        vpc='vpc-01234567';source='sg-01234567';target='sg-89abcdef'
        def group(address, name, group_id, service=None):
            tags={'Application':'nigson','Environment':'stage'}
            if service:tags['Service']=service
            return {'address':address,'type':'aws_security_group','values':{
                'id':group_id,'arn':f'arn:aws:ec2:{REGION}:{ACCOUNT}:security-group/{group_id}',
                'name':name,'vpc_id':vpc,'tags_all':tags}}
        return {'planned_values':{
            'outputs':{'deployment_configuration':{'value':{'variables':{'environment':'stage','region':REGION,'expected_account_id':ACCOUNT,'product_phase':phase}}}},
            'root_module':{'child_modules':[
                {'resources':[{'address':'module.network.aws_vpc.main','values':{'id':vpc}}]},
                {'resources':[group(f'module.compute.aws_security_group.service["{owner}"]','nigson-stage-'+owner,source,owner)]},
                {'resources':[group('module.database.aws_security_group.database','nigson-stage-commerce-database',target)]}]}},
            'resource_changes':[{'address':f'aws_vpc_security_group_egress_rule.owner_database["{owner}"]',
                'type':'aws_vpc_security_group_egress_rule','change':{'actions':['create'],'before':None,
                'after_unknown':{'id':True,'security_group_rule_id':True},
                'after':{'security_group_id':source,'referenced_security_group_id':target,'ip_protocol':'tcp','from_port':5432,'to_port':5432,
                    'cidr_ipv4':None,'cidr_ipv6':None,'prefix_list_id':None,'tags_all':{'Application':'nigson','Environment':'stage'}}}}]}

    def test_only_confirmed_missing_owner_database_rules_are_repaired(self):
        for owner in ['commerce','experience','integration']:
            with self.subTest(owner=owner):R.guard_plan(self.plan(owner))
        plan=self.plan();plan['resource_changes'][0]['change']['after_unknown']['tags_all']={'Application':False,'Environment':False}
        R.guard_plan(plan)
        R.guard_plan(self.plan('ai',5))
        with self.assertRaises(ValueError):R.guard_plan(self.plan('ai',1))

    def test_broader_destinations_ports_protocols_and_unbound_groups_are_denied(self):
        for key,value in [('security_group_id','sg-aaaaaaaa'),('referenced_security_group_id','sg-bbbbbbbb'),
                          ('ip_protocol','-1'),('ip_protocol','udp'),('from_port',0),('to_port',65535),
                          ('from_port',5432.0),('cidr_ipv4','0.0.0.0/0'),('cidr_ipv6','::/0'),('prefix_list_id','pl-01234567')]:
            plan=self.plan();plan['resource_changes'][0]['change']['after'][key]=value
            with self.subTest(key=key,value=value),self.assertRaises(ValueError):R.guard_plan(plan)

    def test_updates_replacements_imports_and_renames_still_require_foundation_reconciliation(self):
        for actions in [['update'],['delete'],['delete','create'],['create','delete']]:
            plan=self.plan();plan['resource_changes'][0]['change']['actions']=actions
            with self.subTest(actions=actions),self.assertRaises(ValueError):R.guard_plan(plan)
        for field,value in [('before',{'id':'existing-rule'}),('importing',{'id':'sgr-01234567'})]:
            plan=self.plan();plan['resource_changes'][0]['change'][field]=value
            with self.subTest(field=field),self.assertRaises(ValueError):R.guard_plan(plan)
        plan=self.plan();plan['resource_changes'][0]['previous_address']='different.owner_database'
        with self.assertRaises(ValueError):R.guard_plan(plan)

    def test_missing_unknown_or_foreign_state_bindings_are_denied(self):
        plan=self.plan();plan['planned_values']={}
        with self.assertRaises(ValueError):R.guard_plan(plan)
        for key in ['security_group_id','referenced_security_group_id','from_port','to_port','tags_all']:
            plan=self.plan();plan['resource_changes'][0]['change']['after_unknown'][key]=True
            with self.subTest(unknown=key),self.assertRaises(ValueError):R.guard_plan(plan)
        for module in [1,2]:
            for key,value in [('vpc_id','vpc-ffffffff'),('name','other-environment'),('arn',f'arn:aws:ec2:{REGION}:999999999999:security-group/sg-01234567'),('tags_all',{'Application':'other','Environment':'stage'})]:
                plan=self.plan();plan['planned_values']['root_module']['child_modules'][module]['resources'][0]['values'][key]=value
                with self.subTest(module=module,key=key),self.assertRaises(ValueError):R.guard_plan(plan)

    def test_other_root_network_rules_cannot_use_the_database_rule_exception(self):
        for address in ['aws_vpc_security_group_egress_rule.owner_dns["commerce-tcp"]','aws_vpc_security_group_ingress_rule.owner_database["commerce"]',
                        'aws_vpc_security_group_egress_rule.owner_database["identity"]']:
            plan=self.plan();plan['resource_changes'][0]['address']=address
            with self.subTest(address=address),self.assertRaises(ValueError):R.guard_plan(plan)


class DatabasePlanDiagnosticsTests(unittest.TestCase):
    def change(self):
        before={'name':'nigson-stage-identity','family':'postgres18','parameter':[
            {'name':'rds.force_ssl','value':'1','apply_method':'pending-reboot'}]}
        after=copy.deepcopy(before);after['parameter'][0]['apply_method']='immediate'
        return {'address':'module.identity.aws_db_parameter_group.identity','type':'aws_db_parameter_group',
                'change':{'actions':['update'],'before':before,'after':after}}

    def test_apply_method_drift_is_reported_without_allowing_database_mutation(self):
        with self.assertRaises(R.RuntimePlanRejected) as error:R.guard_plan({'resource_changes':[self.change()]})
        text=str(error.exception)
        self.assertIn('rds.force_ssl: 1 -> 1',text)
        self.assertIn('pending-reboot -> immediate',text)
        self.assertIn('foundation database reconciliation',text)
        self.assertEqual(error.exception.changes[0]['changed_fields'],['parameter'])

    def test_all_blockers_are_reported_without_raw_state_or_secret_values(self):
        first=self.change()
        second={'address':'module.database.aws_db_instance.database','type':'aws_db_instance','change':{'actions':['update'],
            'before':{'password':'isolated-never-log-old'},'after':{'password':'isolated-never-log-new'}}}
        with self.assertRaises(R.RuntimePlanRejected) as error:R.guard_plan({'resource_changes':[first,second]})
        self.assertEqual(len(error.exception.changes),2)
        self.assertIn(first['address'],str(error.exception));self.assertIn(second['address'],str(error.exception))
        self.assertNotIn('isolated-never-log',str(error.exception)+json.dumps(error.exception.changes))

    def test_unknown_parameter_values_are_redacted(self):
        change=self.change()
        change['change']['before']['parameter'].append({'name':'custom_parameter','value':'isolated-private-old','apply_method':'pending-reboot'})
        change['change']['after']['parameter'].append({'name':'custom_parameter','value':'isolated-private-new','apply_method':'pending-reboot'})
        summary=R.safe_plan_change(change)
        self.assertNotIn('isolated-private',json.dumps(summary))
        self.assertEqual(next(p for p in summary['parameter_changes'] if p['name']=='custom_parameter')['after'],'<redacted>')

    def test_noop_parameter_group_is_not_a_blocker(self):
        change=self.change();change['change']['actions']=['no-op'];change['change']['after']=copy.deepcopy(change['change']['before'])
        R.guard_plan({'resource_changes':[change]})

    def test_runtime_artifact_contains_only_sanitized_blocked_plan(self):
        with tempfile.TemporaryDirectory() as folder:
            events=[];pipeline=Pipeline(folder,events);pipeline.changes=[self.change()]
            config=configuration()
            def derive(applied,infrastructure,selected,aws):
                value=copy.deepcopy(applied);value.update(config)
                value.update(publish_task_definitions=True,activate_identity=False,activate_applications=False,cpu_architecture='ARM64',
                    image_digests={n:v['image'].split('@')[1] for n,v in selected['components'].items() if n!='migration'},migration_image_digest=selected['components']['migration']['image'].split('@')[1])
                return value
            with patch.object(R.defaults,'derive',side_effect=derive):
                setup=R.RuntimeSetup(pipeline,AWS(events),release(),True)
                with self.assertRaises(R.RuntimePlanRejected):setup.run()
            saved=json.loads((Path(folder)/'.build/backend-deploy/deployment.json').read_text())
            self.assertEqual(saved['blocked_plan']['phase'],'runtime-activation-preview')
            self.assertEqual(saved['blocked_plan']['changes'][0]['parameter_changes'][0]['apply_method_after'],'immediate')
            self.assertFalse(any(event.startswith('apply:') or event=='run-task' for event in events))


class TaskRevisionGuardTests(unittest.TestCase):
    def change(self, address='aws_ecs_task_definition.setup["database"]', actions=None, skip=True):
        return {'address':address,'type':'aws_ecs_task_definition', 'change':{
            'actions':actions or ['create','delete'], 'before':{'family':'existing'},
            'after':{'family':'existing','skip_destroy':skip}}}

    def test_known_templates_can_register_revisions(self):
        addresses=['aws_ecs_task_definition.setup["database"]','aws_ecs_task_definition.setup["realm"]',
            'module.identity.aws_ecs_task_definition.identity[0]', 'module.identity.aws_ecs_task_definition.bootstrap[0]',
            'module.compute.aws_ecs_task_definition.service["commerce"]',
            'module.migrations[0].aws_ecs_task_definition.migration["integration"]']
        for address in addresses:
            with self.subTest(address=address):R.guard_plan({'resource_changes':[self.change(address)]})

    def test_destructive_or_unrecognized_changes_are_blocked(self):
        changes=[self.change(actions=['delete']), self.change(actions=['delete','create']),
            self.change(skip=False),self.change('module.identity.aws_ecs_task_definition.unrelated[0]')]
        for change in changes:
            with self.subTest(change=change),self.assertRaises(ValueError):
                R.guard_plan({'resource_changes':[change]})

    def test_imports_and_moves_are_blocked(self):
        for field in ['importing','previous_address']:
            change=self.change()
            if field=='importing':change['change'][field]={'id':'foreign'}
            else:change[field]='foreign'
            with self.subTest(field=field),self.assertRaises(ValueError):R.guard_plan({'resource_changes':[change]})


class DeposedTaskRevisionTests(unittest.TestCase):
    def plan(self):
        address='module.identity.aws_ecs_task_definition.identity[0]'
        before={'family':'nigson-stage-identity','skip_destroy':True,
                'arn':'arn:aws:ecs:us-east-2:123456789012:task-definition/nigson-stage-identity:1'}
        survivor=dict(before,arn=before['arn'][:-1]+'2')
        return {'resource_changes':[{'address':address,'type':'aws_ecs_task_definition','deposed':'1234abcd',
            'change':{'actions':['delete'],'before':before,'after':None}}],
            'planned_values':{'root_module':{'child_modules':[{'resources':[{
                'address':address,'type':'aws_ecs_task_definition','values':survivor}]}]}}}

    def test_retained_deposed_revision_with_surviving_template_is_allowed(self):
        R.guard_plan(self.plan())

    def test_current_deletion_and_nonretained_cleanup_are_blocked(self):
        for mutation in ['not-deposed','not-retained','no-survivor','same-revision','foreign-family','foreign-account','survivor-not-retained','unknown-survivor']:
            plan=self.plan();change=plan['resource_changes'][0]
            survivor=plan['planned_values']['root_module']['child_modules'][0]['resources'][0]['values']
            if mutation=='not-deposed':del change['deposed']
            elif mutation=='not-retained':change['change']['before']['skip_destroy']=False
            elif mutation=='no-survivor':plan['planned_values']={}
            elif mutation=='same-revision':survivor['arn']=change['change']['before']['arn']
            elif mutation=='foreign-family':survivor['arn']=survivor['arn'].replace('stage-identity','stage-commerce')
            elif mutation=='foreign-account':survivor['arn']=survivor['arn'].replace('123456789012','999999999999')
            elif mutation=='survivor-not-retained':survivor['skip_destroy']=False
            elif mutation=='unknown-survivor':survivor['arn']=None
            with self.subTest(mutation=mutation),self.assertRaises(R.RuntimePlanRejected):R.guard_plan(plan)

    def test_blocked_diagnostic_identifies_deposed_and_retention_flags(self):
        plan=self.plan();plan['planned_values']={}
        with self.assertRaises(R.RuntimePlanRejected) as caught:R.guard_plan(plan)
        self.assertIn('deposed revision: true',str(caught.exception))
        self.assertIn('retention enabled before: true',str(caught.exception))


class PendingDeposedSurvivorTests(DeposedTaskRevisionTests):
    def pending(self):
        plan=self.plan()
        values=plan['planned_values']['root_module']['child_modules'][0]['resources'][0]['values']
        values.pop('arn')
        address=plan['resource_changes'][0]['address']
        plan['resource_changes'].append({'address':address,'type':'aws_ecs_task_definition',
            'change':{'actions':['create'], 'before':None, 'after':dict(values), 'after_unknown':{'arn':True}}})
        plan['planned_values']['outputs']={'deployment_configuration':{'value':{'variables':{
            'environment':'stage','expected_account_id':'123456789012','region':'us-east-2'}}}}
        return plan

    def test_unknown_arn_of_explicit_new_registration_is_allowed(self):
        R.guard_plan(self.pending())

    def test_unknown_arn_without_registration_provenance_is_blocked(self):
        for mutation in ['no-create','unknown-not-confirmed','wrong-account','wrong-region','wrong-family','no-retention']:
            plan=self.pending();registration=plan['resource_changes'][1]
            if mutation=='no-create':plan['resource_changes'].pop()
            elif mutation=='unknown-not-confirmed':registration['change']['after_unknown']={}
            elif mutation=='wrong-account':plan['planned_values']['outputs']['deployment_configuration']['value']['variables']['expected_account_id']='999999999999'
            elif mutation=='wrong-region':plan['planned_values']['outputs']['deployment_configuration']['value']['variables']['region']='eu-west-1'
            elif mutation=='wrong-family':registration['change']['after']['family']='nigson-stage-commerce'
            elif mutation=='no-retention':registration['change']['after']['skip_destroy']=False
            with self.subTest(mutation=mutation),self.assertRaises(R.RuntimePlanRejected):R.guard_plan(plan)


class IdentityBootstrapConfigurationTests(unittest.TestCase):
    def test_bootstrap_never_reads_provider_normalized_identity_container_json(self):
        source=(ROOT/'infrastructure/terraform/aws/modules/identity/main.tf').read_text()
        self.assertNotIn('jsondecode(aws_ecs_task_definition.identity[0].container_definitions)',source)
        self.assertIn('container_definitions = jsonencode([local.identity_container])',source)
        self.assertIn('jsonencode([merge(local.identity_container, {',source)


class StoppedTaskDiagnosticTests(unittest.TestCase):
    def test_startup_reason_is_classified_without_provider_payload(self):
        task={'stopCode':'TaskFailedToStart','stoppedReason':
              'ResourceInitializationError: unable to pull secrets: secretsmanager AccessDeniedException private-value',
              'containers':[{'name':'runtime-setup','reason':'private-password'}]}
        result=R.stopped_task_diagnostic(task,'runtime-setup')
        self.assertEqual(result['stop_code'],'TaskFailedToStart')
        self.assertIn('SECRET_RETRIEVAL_FAILED',result['categories'])
        self.assertIn('ACCESS_DENIED',result['categories'])
        self.assertNotIn('private-',json.dumps(result))
        self.assertNotIn('exit_code',result)

    def test_missing_exit_code_and_unknown_reason_never_become_success(self):
        result=R.stopped_task_diagnostic({'stoppedReason':'private-value'},'runtime-setup')
        self.assertEqual(result['stop_code'],'UNKNOWN')
        self.assertFalse(result['container_present'])
        self.assertNotIn('exit_code',result)

    def test_image_platform_and_network_errors_are_distinguished(self):
        for message,category in [('CannotPullContainerError: no matching manifest','IMAGE_PLATFORM_MISMATCH'),
                                 ('CannotStartContainerError: exec format error','EXEC_FORMAT_ERROR'),
                                 ('ResourceInitializationError: i/o timeout','NETWORK_TIMEOUT')]:
            with self.subTest(message=message):
                result=R.stopped_task_diagnostic({'stopCode':'TaskFailedToStart','stoppedReason':message},'runtime-setup')
                self.assertIn(category,result['categories'])

    def test_missing_exit_stops_setup_and_saves_sanitized_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            events=[];pipeline=Pipeline(Path(directory),events);aws=AWS(events)
            original=aws.call
            def call(service,operation,**kwargs):
                result=original(service,operation,**kwargs)
                if operation=='describe-tasks' and aws.setup:
                    result['tasks'][0].update(stopCode='TaskFailedToStart',stoppedReason='ResourceInitializationError: private-value',containers=[])
                return result
            aws.call=call
            setup=R.RuntimeSetup(pipeline,aws,release(),True,realm_check=lambda issuer:None)
            with self.assertRaises(RuntimeError) as caught:
                with patch.object(R.defaults,'derive',side_effect=lambda applied,*args:dict(applied,**configuration(),publish_task_definitions=True,activate_identity=False,activate_applications=False,cpu_architecture='ARM64',image_digests={n:v['image'].split('@')[1] for n,v in release()['components'].items() if n!='migration'},migration_image_digest=release()['components']['migration']['image'].split('@')[1])),patch.object(R.defaults,'seed_internal'):
                    setup.run()
            self.assertIn('TaskFailedToStart',str(caught.exception))
            self.assertNotIn('private-value',str(caught.exception))
            self.assertNotIn('migration',events)
            self.assertEqual(setup.runner.record['setup_tasks']['database']['status'],'FAILED_TO_START')


class DefaultsAWS:
    def __init__(self, actor):
        self.actor = actor

    def call(self, service, operation, **kwargs):
        self.assertion = (service, operation)
        if (service, operation) != ('kms', 'get-public-key') or kwargs['key_id'] != self.actor:
            raise AssertionError((service, operation, kwargs))
        return {'KeyId': self.actor, 'KeySpec': 'ECC_NIST_P256', 'KeyUsage': 'SIGN_VERIFY', 'PublicKey': 'QUJD'}


class RuntimeDefaultsTests(unittest.TestCase):
    def test_stage_services_receive_an_approved_problem_type_base(self):
        actor = f'arn:aws:kms:{REGION}:{ACCOUNT}:key/' + 'a' * 36
        session = f'arn:aws:kms:{REGION}:{ACCOUNT}:key/' + 'b' * 36
        infrastructure = {'account_id': ACCOUNT, 'region': REGION, 'runtime_actor_key_arn': actor,
                          'runtime_session_key_arn': session, 'private_subnet_cidrs': ['10.0.0.0/24'],
                          'identity_issuer': 'https://auth.stage.nigson.com/realms/nigson-stage',
                          'database_address': 'db.example.internal', 'frontend_url': 'https://stage.nigson.com',
                          'api_url': 'https://api.stage.nigson.com', 'key_administrator_principal_arn': 'arn:aws:iam::123456789012:role/admin'}
        result = R.defaults.derive(values(), infrastructure, release(), DefaultsAWS(actor))
        for owner in ['commerce', 'experience', 'integration']:
            with self.subTest(owner=owner):
                self.assertEqual(result['application_environment'][owner]['NIGSON_PROBLEM_TYPE_BASE'],
                                 'https://api.stage.nigson.com/problems')
