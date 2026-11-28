#!/usr/bin/env python3
"""Manual, state-scoped staging teardown. Never invoked by deployment workflows."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import uuid

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('destroy_commands', ROOT/'scripts/infra/first-account-pipeline.py')
infra = importlib.util.module_from_spec(spec)
spec.loader.exec_module(infra)


def resources(state):
    result = []
    def collect(module):
        result.extend(item for item in module.get('resources', []) if item.get('mode') == 'managed')
        for child in module.get('child_modules', []):
            collect(child)
    collect(state.get('values', {}).get('root_module', {}))
    return result


def validate_destroy_plan(plan):
    changes = []
    for item in plan.get('resource_changes', []):
        actions = item['change']['actions']
        if actions not in [['delete'], ['no-op'], ['read']]:
            raise ValueError('Teardown refuses resource creation/update/replacement: '+item['address'])
        if actions == ['delete']:
            changes.append(item['address'])
    return changes


def configuration(account, region, backend):
    return {'terraform': {'required_version':'= 1.12.2',
            'required_providers':{'aws':{'source':'hashicorp/aws','version':'6.15.0'}},
            'backend':{backend:{}}},
        'provider':{'aws':[{'region':region,'allowed_account_ids':[account]},
                           {'alias':'global','region':'us-east-1','allowed_account_ids':[account]}]}}


class Teardown:
    def __init__(self, account, region, action, confirmation='', commands=None, work=None):
        if not re.fullmatch(r'[0-9]{12}', account or '') or not re.fullmatch(r'[a-z]{2}-[a-z]+-[0-9]+',region or ''):
            raise ValueError('Valid AWS_EXPECTED_ACCOUNT_ID and AWS_REGION are required')
        if action not in {'plan','destroy'}:
            raise ValueError('Choose plan or destroy')
        if action == 'destroy' and confirmation != 'DESTROY nigson-stage '+account:
            raise ValueError('Confirmation must be exactly: DESTROY nigson-stage <AWS account ID>')
        if os.environ.get('TF_WORKSPACE','default') != 'default':
            raise ValueError('Only the default workspace is supported')
        self.account,self.region,self.action = account,region,action
        self.commands = commands or infra.Commands()
        self.work = work or ROOT/'.build/destroy-stage'/str(uuid.uuid4())
        self.bucket = f'nigson-{account}-{region}-terraform-state'
        self.keys = {name:f'nigson/{name}/stage/terraform.tfstate' for name in ['first-account','bootstrap']}

    def aws(self, service, operation, *args):
        return self.commands.aws(service,operation,*args,'--region',self.region)

    def tf(self, directory, *args):
        return self.commands.call(['terraform',f'-chdir={directory}',*args],capture=True)

    def directory(self, name):
        directory = self.work/name
        directory.mkdir(parents=True,mode=0o700)
        (directory/'terraform.tf.json').write_text(json.dumps(configuration(self.account,self.region,'s3')))
        shutil.copyfile(ROOT/'infrastructure/terraform/aws/bootstrap/.terraform.lock.hcl',directory/'.terraform.lock.hcl')
        self.tf(directory,'init','-input=false','-lockfile=readonly',
                '-backend-config=bucket='+self.bucket,'-backend-config=key='+self.keys[name],
                '-backend-config=region='+self.region,'-backend-config=encrypt=true',
                '-backend-config=use_lockfile=true')
        return directory

    def plan(self, directory, label):
        plan = directory/(label+'.tfplan')
        self.tf(directory,'plan','-destroy','-input=false','-lock-timeout=5m','-out='+str(plan))
        changes = validate_destroy_plan(json.loads(self.tf(directory,'show','-json',str(plan))))
        print(label+': '+str(len(changes))+' resources to delete',flush=True)
        for address in changes:
            print('delete: '+address,flush=True)
        return plan

    def empty_bucket(self, bucket):
        # Do not use `aws s3 rm`: it leaves noncurrent versions/delete markers.
        while True:
            page = self.aws('s3api','list-object-versions','--bucket',bucket,'--expected-bucket-owner',self.account,
                            '--max-keys','1000','--no-paginate')
            entries = [{'Key':item['Key'],'VersionId':item['VersionId']}
                       for field in ['Versions','DeleteMarkers'] for item in page.get(field,[])]
            if not entries:
                break
            response=self.aws('s3api','delete-objects','--bucket',bucket,'--expected-bucket-owner',self.account,
                             '--delete',json.dumps({'Objects':entries,'Quiet':True}))
            if response.get('Errors'):
                raise RuntimeError('Bucket cleanup failed; teardown stopped without deleting the state bucket')
        # Unversioned objects are also returned as version null by ListObjectVersions.

    def empty_repository(self, name):
        while True:
            page=self.aws('ecr','list-images','--registry-id',self.account,'--repository-name',name,
                          '--max-results','100','--no-paginate')
            images=page.get('imageIds',[])
            if not images:break
            result=self.aws('ecr','batch-delete-image','--registry-id',self.account,'--repository-name',name,
                            '--image-ids',json.dumps(images))
            if result.get('failures'):raise RuntimeError('ECR cleanup failed')

    def prepare_platform(self, inventory):
        snapshots=[]
        # Quiesce services before stopping one-shot tasks or purging stored data.
        for item in inventory:
            if item['type']=='aws_ecs_service':
                values=item['values']
                self.aws('ecs','update-service','--cluster',values['cluster'],'--service',values['name'],'--desired-count','0')
                self.commands.call(['aws','ecs','wait','services-stable','--cluster',values['cluster'],
                                    '--services',values['name'],'--region',self.region],capture=True)
        for item in inventory:
            if item['type']=='aws_ecs_cluster':
                cluster=item['values']['arn']
                tasks=self.aws('ecs','list-tasks','--cluster',cluster).get('taskArns',[])
                for task in tasks:self.aws('ecs','stop-task','--cluster',cluster,'--task',task,'--reason','Authorized staging teardown')
                for offset in range(0,len(tasks),100):
                    self.commands.call(['aws','ecs','wait','tasks-stopped','--cluster',cluster,'--tasks',
                                        *tasks[offset:offset+100],'--region',self.region],capture=True)
        for item in inventory:
            values=item['values'];kind=item['type']
            if kind=='aws_db_instance':
                self.aws('rds','modify-db-instance','--db-instance-identifier',values['identifier'],
                         '--no-deletion-protection','--apply-immediately')
                self.commands.call(['aws','rds','wait','db-instance-available','--db-instance-identifier',values['identifier'],
                                    '--region',self.region],capture=True)
                if not values.get('skip_final_snapshot',False):
                    snapshots.append(values['final_snapshot_identifier'])
            elif kind=='aws_lb':
                self.aws('elbv2','modify-load-balancer-attributes','--load-balancer-arn',values['arn'],
                         '--attributes','Key=deletion_protection.enabled,Value=false')
            elif kind=='aws_s3_bucket':self.empty_bucket(values['id'])
            elif kind=='aws_ecr_repository':self.empty_repository(values['name'])
        return snapshots

    def retained_tasks(self, inventory):
        families={item['values']['family'] for item in inventory if item['type']=='aws_ecs_task_definition'}
        seen=set()
        for family in sorted(families):
            for status in ['ACTIVE','INACTIVE']:
                arns=self.aws('ecs','list-task-definitions','--family-prefix',family,'--status',status).get('taskDefinitionArns',[])
                for arn in arns:
                    # family-prefix is a prefix search, so verify exact family/account/region.
                    if not re.fullmatch(r'arn:aws:ecs:'+re.escape(self.region)+':'+self.account+
                                        ':task-definition/'+re.escape(family)+r':[0-9]+',arn):continue
                    if arn in seen:continue
                    seen.add(arn)
                    if status=='ACTIVE':self.aws('ecs','deregister-task-definition','--task-definition',arn)
                    result=self.aws('ecs','delete-task-definitions','--task-definitions',arn)
                    if result.get('failures'):raise RuntimeError('Retained task revision cleanup requires operator attention')

    def run(self):
        if self.aws('sts','get-caller-identity').get('Account') != self.account:
            raise ValueError('Credentials do not match the requested account')
        self.work.mkdir(parents=True,mode=0o700)
        # Refuse to erase another environment/project's state in the same bucket.
        keys=self.aws('s3api','list-objects-v2','--bucket',self.bucket,'--expected-bucket-owner',self.account).get('Contents',[])
        allowed=set(self.keys.values()) | {key+'.tflock' for key in self.keys.values()}
        if any(item['Key'] not in allowed for item in keys):
            raise ValueError('State bucket contains other keys; refusing whole-bootstrap teardown')
        present={name for name,key in self.keys.items() if any(item['Key']==key for item in keys)}
        if 'bootstrap' not in present:raise ValueError('Bootstrap state is missing; refusing resource discovery by name alone')
        directories={name:self.directory(name) for name in self.keys if name in present}
        states={name:json.loads(self.tf(directory,'show','-json')) for name,directory in directories.items()}
        bootstrap_configuration=states['bootstrap'].get('values',{}).get('outputs',{}).get('configuration',{}).get('value') or {}
        if any(bootstrap_configuration.get(key) != expected for key,expected in {
            'expected_account_id':self.account,'region':self.region,'environment':'stage'}.items()):
            raise ValueError('Bootstrap state does not identify this staging account and region')
        inventories={name:resources(state) for name,state in states.items()}
        # Read-only preview of both stacks before any destructive preparation.
        for name,directory in directories.items():self.plan(directory,name+'-destroy-preview')
        if self.action=='plan':
            print('Preview only. Destroy deletes staging database data, bucket versions, image artifacts and DNS. KMS/secrets may remain pending deletion.')
            return
        if 'first-account' in directories:
            platform=directories['first-account']
            snapshots=self.prepare_platform(inventories['first-account'])
            plan=self.plan(platform,'platform-destroy')
            self.tf(platform,'apply','-input=false','-lock-timeout=5m',str(plan))
            self.retained_tasks(inventories['first-account'])
            for snapshot in snapshots:self.aws('rds','delete-db-snapshot','--db-snapshot-identifier',snapshot)
        # Move bootstrap state off S3 before deleting its backend bucket. No state
        # is uploaded as an artifact; a failed local teardown needs secure recovery.
        bootstrap=directories['bootstrap']
        (bootstrap/'terraform.tf.json').write_text(json.dumps(configuration(self.account,self.region,'local')))
        self.tf(bootstrap,'init','-migrate-state','-force-copy','-input=false','-lockfile=readonly')
        # Keep the backend bucket until every other bootstrap resource is gone.
        # Removing only this address transfers its final deletion to the code below.
        if any(item['type']=='aws_s3_bucket' and item['address']=='aws_s3_bucket.state' for item in inventories['bootstrap']):
            self.tf(bootstrap,'state','rm','aws_s3_bucket.state')
        try:
            plan=self.plan(bootstrap,'bootstrap-destroy')
            self.tf(bootstrap,'apply','-input=false','-lock-timeout=5m',str(plan))
        finally:
            state=bootstrap/'terraform.tfstate'
            if state.exists():
                # Preserve current recovery state privately if teardown fails. Never
                # send state/plans to GitHub artifacts or print their contents.
                self.aws('s3api','put-object','--bucket',self.bucket,'--expected-bucket-owner',self.account,
                         '--key',self.keys['bootstrap'],'--body',str(state),'--server-side-encryption','AES256')
        self.empty_bucket(self.bucket)
        self.aws('s3api','delete-bucket','--bucket',self.bucket,'--expected-bucket-owner',self.account)
        print('Staging teardown completed. Remove the stage NS delegation in Squarespace. '
              'KMS keys and Secrets Manager entries follow their configured deletion waiting periods. '
              'Pre-existing/untracked resources and historical backups were not deleted.')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['plan','destroy'])
    args=parser.parse_args()
    try:
        Teardown(os.environ.get('AWS_EXPECTED_ACCOUNT_ID',''),os.environ.get('AWS_REGION',''),args.action,
                 os.environ.get('DESTROY_CONFIRMATION','')).run()
    except (ValueError,RuntimeError,KeyError) as error:
        raise SystemExit(str(error)) from None
