"""Identity policy and authenticated backup checks; no production account defaults."""
import importlib.util
import json
import re
from pathlib import Path
import sys
import subprocess
import os
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'scripts/identity'))
from backup import decrypt, encrypt
from realm_policy import realm_policy


class IdentityOperationsTest(unittest.TestCase):
    def policy(self, phase=1):
        return realm_policy('isolated-test','https://bff.synthetic.test/bff/callback',phase,'synthetic-test-policy','test',3600)
    def test_exact_confidential_pkce_and_no_bp1_ai(self):
        policy = self.policy()
        bff = policy['clients'][0]
        self.assertFalse(bff['publicClient']);self.assertFalse(bff['directAccessGrantsEnabled'])
        self.assertEqual(bff['attributes']['pkce.code.challenge.method'],'S256')
        self.assertEqual(len(bff['redirectUris']),1)
        self.assertEqual(bff['attributes']['exclude.issuer.from.auth.response'],'true')
        self.assertEqual(bff['attributes']['exclude.session.state.from.auth.response'],'true')
        self.assertNotIn('nigson-ai',{c['clientId'] for c in policy['clients']})
        self.assertIn('nigson-ai',{c['clientId'] for c in self.policy(5)['clients']})
    def test_signed_profile_mappers_are_explicit_and_id_token_only(self):
        mappers={m['name']:m for m in self.policy()['clients'][0]['protocolMappers']}
        for name in ('email','email_verified','name'):
            self.assertEqual(mappers[name]['config']['id.token.claim'],'true')
            self.assertEqual(mappers[name]['config']['access.token.claim'],'false')
        self.assertEqual(mappers['email_verified']['config']['jsonType.label'],'boolean')
        self.assertEqual(mappers['email']['config']['user.attribute'],'email')
    def test_scopes_are_authoritative_operation_grants(self):
        rows = json.loads((ROOT/'contracts/security/workload-scopes.json').read_text())
        policy = self.policy()
        for client in policy['clients'][1:]:
            wanted={r['scope'] for r in rows if r['client']==client['clientId'] and r['owner']!='ai' and r['phase']<=1}
            self.assertEqual(set(client['defaultClientScopes']),wanted)
            self.assertFalse(client['fullScopeAllowed']);self.assertEqual(client['optionalClientScopes'],[])
    def test_realm_uses_the_nigson_login_theme_baked_into_the_image(self):
        self.assertEqual(self.policy()['loginTheme'],'nigson')
        dockerfile=(ROOT/'infrastructure/docker/keycloak/Dockerfile').read_text()
        self.assertIn('infrastructure/docker/keycloak/themes/nigson /opt/keycloak/themes/nigson',dockerfile)
        self.assertTrue((ROOT/'infrastructure/docker/keycloak/themes/nigson/login/theme.properties').is_file())
    def test_self_registration_on_stage_and_prod(self):
        # Customers sign up on Keycloak's own page in stage and production (owner decision);
        # other environments keep self-registration off.
        for environment, allowed in [('stage', True), ('prod', True), ('qa', False), ('test', False)]:
            policy = realm_policy('nigson-' + environment, 'https://shop.nigson.com/bff/callback', 1, 'rev', environment, 3600)
            self.assertIs(policy['registrationAllowed'], allowed, environment)
            # The themed page registers by email with the same 12-character minimum as the app.
            self.assertIs(policy.get('registrationEmailAsUsername', False), allowed, environment)
            self.assertEqual('length(12)' in policy.get('passwordPolicy', ''), allowed, environment)
    def test_registration_page_is_themed_like_the_web_app(self):
        theme=ROOT/'infrastructure/docker/keycloak/themes/nigson/login'
        register=(theme/'register.ftl').read_text(); layout=(theme/'template.ftl').read_text()
        messages=(theme/'messages/messages_en.properties').read_text()
        self.assertIn('nigsonPasswordHint',register); self.assertIn('url.loginUrl',register)
        self.assertIn('passwordVisibility.js',register)
        self.assertIn('nigson-brand',layout); self.assertTrue((theme/'resources/img/hero-accessories.jpg').is_file())
        self.assertIn('doRegister=Create account',messages)
        # Passwords are posted only to Keycloak's own registration action.
        self.assertIn('action="${url.registrationAction}"',register)
    def test_email_verification_on_stage_and_prod_without_secrets_in_the_policy(self):
        for environment, required in [('stage', True), ('prod', True), ('qa', False), ('test', False)]:
            policy = realm_policy('nigson-' + environment, 'https://shop.nigson.com/bff/callback', 1, 'rev', environment, 3600)
            self.assertIs(policy['verifyEmail'], required, environment)
            self.assertNotIn('smtpServer', policy)
    def test_bff_requested_scopes_exist_and_are_assigned(self):
        # The BFF sends scope=openid profile email; Keycloak rejects scopes the client lacks.
        policy = self.policy()
        names = {scope['name'] for scope in policy['clientScopes']}
        self.assertTrue({'profile','email'} <= names)
        bff = policy['clients'][0]
        self.assertEqual(bff['clientId'],'nigson-bff')
        self.assertEqual(set(bff['defaultClientScopes']),{'profile','email'})
        # Claims stay on the client's own explicit mappers, not on these scopes.
        self.assertTrue(all(scope['protocolMappers']==[] for scope in policy['clientScopes'] if scope['name'] in {'profile','email'}))
    def test_provisioning_adds_missing_bff_scopes_without_removing_any(self):
        import admin
        policy = self.policy()
        calls = []
        class Recorder(admin.Admin):
            def __init__(self): pass
            def request(self, path, method='GET', body=None, form=False):
                calls.append((method, path))
                if path == '/admin/realms': return [{'realm': policy['realm']}]
                if path.endswith('/client-scopes'): return [{'name': s['name'], 'id': 'id-' + s['name']} for s in policy['clientScopes']]
                if path.endswith('/roles'): return [{'name': r['name']} for r in policy['roles']['realm']]
                if path.endswith('/clients'): return [{'clientId': c['clientId'], 'id': 'cid-' + c['clientId']} for c in policy['clients']]
                if '/clients?' in path: return [{'id': 'cid-' + path.rsplit('=', 1)[1]}]
                if path.endswith('/protocol-mappers/models'): return []
                if path.endswith('cid-nigson-bff/default-client-scopes'): return [{'name': 'email', 'id': 'id-email'}, {'name': 'web-origins', 'id': 'id-web-origins'}]
                if path.endswith('/default-client-scopes'): return []
                if path == '/admin/realms/master': return {'attributes': {}}
                return {}
            def staff_flow(self, prefix): pass
        Recorder().provision(policy, {c['clientId']: 'x' * 40 for c in policy['clients']})
        bff = [c for c in calls if 'cid-nigson-bff/default-client-scopes' in c[1]]
        self.assertIn(('PUT', '/admin/realms/' + policy['realm'] + '/clients/cid-nigson-bff/default-client-scopes/id-profile'), bff)
        self.assertNotIn('DELETE', {method for method, _ in bff})
    def test_master_realm_login_uses_the_private_admin_hostname(self):
        import admin
        policy = self.policy()
        bodies = {}
        class Recorder(admin.Admin):
            def __init__(self): pass
            def request(self, path, method='GET', body=None, form=False):
                if method == 'PUT' and path == '/admin/realms/master': bodies['master'] = body
                if path == '/admin/realms': return [{'realm': policy['realm']}]
                if path.endswith('/client-scopes'): return [{'name': s['name'], 'id': 'id-' + s['name']} for s in policy['clientScopes']]
                if path.endswith('/roles'): return [{'name': r['name']} for r in policy['roles']['realm']]
                if path.endswith('/clients'): return [{'clientId': c['clientId'], 'id': 'cid-' + c['clientId']} for c in policy['clients']]
                if '/clients?' in path: return [{'id': 'cid-' + path.rsplit('=', 1)[1]}]
                if path.endswith('/protocol-mappers/models') or path.endswith('/default-client-scopes'): return []
                if path == '/admin/realms/master': return {'attributes': {'kept': 'yes'}}
                return {}
            def staff_flow(self, prefix): pass
        secrets = {c['clientId']: 'x' * 40 for c in policy['clients']}
        Recorder().provision(policy, secrets, 'https://identity-admin.stage.synthetic.test')
        self.assertEqual(bodies['master']['attributes']['frontendUrl'], 'https://identity-admin.stage.synthetic.test')
        self.assertEqual(bodies['master']['attributes']['kept'], 'yes')
        Recorder().provision(policy, secrets)
        self.assertNotIn('frontendUrl', bodies['master']['attributes'])
    def test_registry_matches_master_internal_contracts(self):
        master=(ROOT/'BACKEND_IMPLEMENTATION_MASTER.md').read_text()
        rows=json.loads((ROOT/'contracts/security/workload-scopes.json').read_text())
        expected=set()
        for match in re.finditer(r'^### (API-\d+) (\w+) (/internal/[^\n]+)\n(.*?)(?=^### |^# |\Z)',master,re.M|re.S):
            metadata=re.search(r'Service / module / phase:\*\* (\w+) / [^/]+ / BP([1-5])',match[4]);self.assertIsNotNone(metadata)
            authorization=re.search(r'Authorization:\*\* ([^\n]+)',match[4]);self.assertIsNotNone(authorization)
            for client,scope in re.findall(r'SERVICE_(COMMERCE|EXPERIENCE|INTEGRATION|AI):([A-Za-z0-9._-]+)',authorization[1]):
                expected.add((match[1],match[2],match[3],metadata[1],'nigson-'+client.lower(),scope,int(metadata[2])))
        actual={(r['api'],r['method'],r['path'],r['owner'],r['client'],r['scope'],r['phase']) for r in rows if r['path'].startswith('/internal/')}
        self.assertEqual(actual,expected)
        self.assertEqual(len(actual),sum(1 for r in rows if r['path'].startswith('/internal/')))
    def test_no_mock_production_configuration(self):
        for callback in ('https://bff.synthetic.test/bff/callback','http://localhost/bff/callback','https://approved.invalid/*','https://bff.synthetic.test/bff/callback?override=true'):
            with self.assertRaises(ValueError): realm_policy('isolated-test',callback,1,'synthetic','prod',3600)
        with self.assertRaises(ValueError): realm_policy('master','https://bff.synthetic.test/bff/callback',1,'synthetic','test',3600)
    def test_backup_authentication_revision_and_exclusive_target(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);source=root/'dump';key=root/'key';cipher=root/'encrypted';restored=root/'restored'
            source.write_bytes(b'test-identity-data'*100000);key.write_bytes(bytes(range(32)))
            source.chmod(0o600);key.chmod(0o600)
            encrypt(source,cipher,key,'synthetic-policy')
            decrypt(cipher,restored,key,'synthetic-policy');self.assertEqual(restored.read_bytes(),source.read_bytes())
            with self.assertRaises(FileExistsError): encrypt(source,cipher,key,'synthetic-policy')
            with self.assertRaises(ValueError): decrypt(cipher,root/'wrong-revision',key,'other-policy')
            raw=bytearray(cipher.read_bytes());raw[-1]^=1;cipher.write_bytes(raw)
            with self.assertRaises(Exception): decrypt(cipher,root/'tampered',key,'synthetic-policy')
            self.assertFalse((root/'tampered').exists());self.assertEqual(list(root.glob('*.verifying-*')),[])
    def test_keycloak_declares_private_writable_cache_volume_for_nonroot(self):
        source=(ROOT/'infrastructure/docker/keycloak/Dockerfile').read_text()
        self.assertIn('chown 1000:0 /tmp /opt/keycloak/data && chmod 0700 /tmp',source)
        self.assertIn('VOLUME ["/opt/keycloak/data", "/tmp"]',source)
        self.assertLess(source.index('USER 0'),source.index('chown 1000:0 /tmp'))
        self.assertLess(source.index('chown 1000:0 /tmp'),source.index('USER 1000:0'))

    def test_optimized_wrapper_fails_closed_before_network(self):
        wrapper = str(ROOT/'infrastructure/docker/keycloak/production-entrypoint.sh')
        for mode,args in [('local',['start','--optimized']),('prod',['start-dev']),('prod',['start','--optimized']),('prod',['bootstrap-admin','user'])]:
            run=subprocess.run(['bash',wrapper,*args],env={'PATH':os.environ['PATH'],'APP_ENV':mode},capture_output=True,text=True,timeout=5)
            self.assertEqual(run.returncode,78)
            self.assertEqual(run.stderr.strip(),'IDENTITY_CONFIGURATION_REJECTED')
    def test_private_admin_target_has_no_redirect_or_userinfo(self):
        from admin import Admin
        for url in ('http://localhost','https://user:password@localhost','https://localhost/path','https://localhost?override=true'):
            with self.assertRaises(ValueError): Admin(url,'/not-used')
    def test_audit_policy_is_explicit(self):
        for retention in (0,-1,True):
            with self.assertRaises(ValueError): realm_policy('isolated-test','https://bff.synthetic.test/bff/callback',1,'synthetic','test',retention)
        policy=self.policy();self.assertTrue(policy['eventsEnabled']);self.assertTrue(policy['adminEventsEnabled']);self.assertFalse(policy['adminEventsDetailsEnabled']);self.assertEqual(policy['eventsExpiration'],3600);self.assertEqual(policy['attributes']['adminEventsExpiration'],'3600')
    def test_private_file_permissions_required(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);source=root/'dump';key=root/'key';source.write_bytes(b'test');key.write_bytes(b'x'*32)
            source.chmod(0o644);key.chmod(0o600)
            with self.assertRaises(ValueError): encrypt(source,root/'encrypted',key,'synthetic')
