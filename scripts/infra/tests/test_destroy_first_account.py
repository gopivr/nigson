"""Offline staging teardown tests. Never contacts AWS."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location('destroy_stage',ROOT/'scripts/infra/destroy-first-account.py')
D=importlib.util.module_from_spec(spec);spec.loader.exec_module(D)
ACCOUNT='123456789012'
REGION='us-east-2'


class FakeCommands:
    def __init__(self):self.calls=[];self.foreign=False;self.wrong_account=False;self.bad_plan=False
    def aws(self,service,operation,*args):
        self.calls.append((service,operation,args))
        if operation=='get-caller-identity':return {'Account':'999999999999' if self.wrong_account else ACCOUNT}
        if operation=='list-objects-v2':return {'Contents':[{'Key':'nigson/bootstrap/stage/terraform.tfstate'}]+([{'Key':'unrelated.tfstate'}] if self.foreign else [])}
        return {}
    def call(self,args,capture=False):
        self.calls.append(tuple(args))
        if args[0]=='terraform' and 'show' in args:
            if args[-1].endswith('.tfplan'):
                return json.dumps({'resource_changes':[{'address':'aws_s3_bucket.state','change':{'actions':['create'] if self.bad_plan else ['delete']}}]})
            return json.dumps({'values':{'outputs':{'configuration':{'value':{'expected_account_id':ACCOUNT,'region':REGION,'environment':'stage'}}},
                'root_module':{'resources':[{'mode':'managed','address':'aws_s3_bucket.state','type':'aws_s3_bucket','values':{'id':f'nigson-{ACCOUNT}-{REGION}-terraform-state'}}]}}})
        if args[0]=='terraform' and 'init' in args and '-migrate-state' in args:
            directory=Path(args[1].removeprefix('-chdir='));(directory/'terraform.tfstate').write_text('{}')
        return ''


class DestroyTests(unittest.TestCase):
    def test_confirmation_is_required_before_any_aws_call(self):
        with self.assertRaises(ValueError):D.Teardown(ACCOUNT,REGION,'destroy',confirmation='yes')
    def test_plan_never_mutates_aws_or_applies_terraform(self):
        with tempfile.TemporaryDirectory() as directory:
            commands=FakeCommands();D.Teardown(ACCOUNT,REGION,'plan',commands=commands,work=Path(directory)/'work').run()
            self.assertFalse(any('apply' in call or 'state' in call and 'rm' in call for call in commands.calls))
            self.assertFalse(any(call[0]!='terraform' and call[1] not in {'get-caller-identity','list-objects-v2'} for call in commands.calls))
    def test_foreign_state_or_account_stops_before_init(self):
        for field in ['foreign','wrong_account']:
            with self.subTest(field=field),tempfile.TemporaryDirectory() as directory:
                commands=FakeCommands();setattr(commands,field,True)
                with self.assertRaises(ValueError):D.Teardown(ACCOUNT,REGION,'plan',commands=commands,work=Path(directory)/'work').run()
                self.assertFalse(any(call[0]=='terraform' for call in commands.calls))
    def test_create_update_and_replacement_plans_are_rejected(self):
        for actions in [['create'],['update'],['delete','create'],['create','delete']]:
            with self.subTest(actions=actions),self.assertRaises(ValueError):D.validate_destroy_plan({'resource_changes':[{'address':'resource','change':{'actions':actions}}]})
    def test_state_bucket_deleted_last_after_private_recovery_checkpoint(self):
        with tempfile.TemporaryDirectory() as directory:
            commands=FakeCommands();D.Teardown(ACCOUNT,REGION,'destroy','DESTROY nigson-stage '+ACCOUNT,commands,Path(directory)/'work').run()
            self.assertEqual(commands.calls[-1][:2],('s3api','delete-bucket'))
            checkpoint=next(i for i,c in enumerate(commands.calls) if c[:2]==('s3api','put-object'))
            apply=next(i for i,c in enumerate(commands.calls) if c[0]=='terraform' and 'apply' in c)
            self.assertGreater(checkpoint,apply)
            self.assertTrue(any(c[0]=='terraform' and 'state' in c and 'rm' in c for c in commands.calls))
    def test_failed_bootstrap_destroy_keeps_backend_and_private_recovery_state(self):
        with tempfile.TemporaryDirectory() as directory:
            commands=FakeCommands();original=commands.call
            def call(args,capture=False):
                result=original(args,capture)
                if args[0]=='terraform' and 'apply' in args:raise RuntimeError('simulated deletion failure')
                return result
            commands.call=call
            with self.assertRaises(RuntimeError):D.Teardown(ACCOUNT,REGION,'destroy','DESTROY nigson-stage '+ACCOUNT,commands,Path(directory)/'work').run()
            self.assertTrue(any(c[:2]==('s3api','put-object') for c in commands.calls))
            self.assertFalse(any(c[:2]==('s3api','delete-bucket') for c in commands.calls))

    def test_versioned_bucket_cleanup_handles_delete_markers(self):
        commands=FakeCommands();subject=D.Teardown(ACCOUNT,REGION,'plan',commands=commands)
        pages=[{'Versions':[{'Key':'a','VersionId':'v1'}],'DeleteMarkers':[{'Key':'a','VersionId':'v2'}]},{}]
        def aws(service,operation,*args):
            commands.calls.append((service,operation,args))
            return pages.pop(0) if operation=='list-object-versions' else {}
        subject.aws=aws;subject.empty_bucket('owned')
        deletion=next(c for c in commands.calls if c[1]=='delete-objects')
        self.assertEqual(len(json.loads(deletion[2][-1])['Objects']),2)
    def test_workflow_has_manual_trigger_and_shared_deployment_lock(self):
        source=(ROOT/'.github/workflows/backend-aws-destroy.yml').read_text()
        self.assertIn('workflow_dispatch:',source)
        self.assertNotIn('pull_request:',source)
        self.assertNotIn('\n  push:',source)
        self.assertIn('group: nigson-stage-deployment',source)
        self.assertIn('environment: stage',source)
        self.assertNotIn('upload-artifact',source)
