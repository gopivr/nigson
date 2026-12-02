"""Offline checks: bootstrap diagnostics never expose credentials or SQL."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'scripts/identity'))
import bootstrap_runtime as B


class BootstrapDiagnosticsTests(unittest.TestCase):
    def test_postgres_privilege_and_authentication_failures_are_distinguished(self):
        for error, category in [(B.psycopg.errors.InsufficientPrivilege('private-sql password=private-value'), 'DATABASE_INSUFFICIENT_PRIVILEGE SQLSTATE=42501'),
                                (B.psycopg.errors.InvalidPassword('private-value'), 'DATABASE_AUTHENTICATION_FAILED SQLSTATE=28P01')]:
            with self.subTest(category=category):
                self.assertEqual(B.failure_category(error),category)

    def test_unknown_and_connection_errors_never_print_raw_messages(self):
        for error in [ValueError('private-value'),RuntimeError('private-value'),B.psycopg.OperationalError('private-value')]:
            with self.subTest(error=type(error).__name__):
                message=B.safe_failure_message(error)
                self.assertNotIn('private-value',message)
                self.assertIn('RUNTIME_PROVISIONING_FAILED',message)

    def test_known_drift_is_preserved_and_phase_does_not_hide_failure(self):
        def operation():raise ValueError('OWNER_SCHEMA_DRIFT')
        with patch('builtins.print'), self.assertRaises(B.SetupPhaseFailure) as caught:
            B.run_phase('owner_database',operation)
        self.assertEqual(B.safe_failure_message(caught.exception),
                         'RUNTIME_PROVISIONING_FAILED phase=owner_database category=OWNER_SCHEMA_DRIFT')

    def test_success_continues_and_emits_only_phase(self):
        with patch('builtins.print') as output:
            self.assertEqual(B.run_phase('identity_database',lambda:42),42)
        output.assert_called_once_with('RUNTIME_SETUP_PHASE=identity_database',flush=True)


class BootstrapFilesystemDiagnosticsTests(unittest.TestCase):
    def test_filesystem_errors_do_not_expose_paths_or_credentials(self):
        import errno
        for error,category in [(PermissionError(errno.EACCES,'private-value','private-path'),'FILESYSTEM_PERMISSION_DENIED'),
            (FileNotFoundError(errno.ENOENT,'private-value'),'TEMPORARY_DIRECTORY_UNAVAILABLE'),
            (OSError(errno.EROFS,'private-value'),'FILESYSTEM_READ_ONLY'),
            (OSError(errno.ENOSPC,'private-value'),'EPHEMERAL_STORAGE_FULL')]:
            with self.subTest(category=category):
                message=B.safe_failure_message(error)
                self.assertIn(category,message)
                self.assertNotIn('private-',message)

    def test_temp_failure_precedes_all_database_operations(self):
        with patch.dict(B.os.environ,{'APP_ENV':'stage','SETUP_MODE':'database'},clear=True),patch.object(B.tempfile,'TemporaryDirectory',side_effect=PermissionError('private-path')),patch.object(B,'database_roles') as database:
            with self.assertRaises(B.SetupPhaseFailure) as caught:B.main()
        self.assertEqual(caught.exception.phase,'temporary_storage')
        self.assertIn('FILESYSTEM_PERMISSION_DENIED',B.safe_failure_message(caught.exception))
        database.assert_not_called()

    def test_operations_image_declares_private_owned_temporary_volume(self):
        root=Path(__file__).resolve().parents[2]
        source=(root/'infrastructure/docker/keycloak/Operations.Dockerfile').read_text()
        self.assertIn('chown 10001:10001 /tmp && chmod 0700 /tmp',source)
        self.assertIn('VOLUME ["/tmp"]',source)
        self.assertIn('USER 10001:10001',source)


class RealmSetupTests(unittest.TestCase):
    ENV = {'APP_ENV': 'stage', 'SETUP_REALM_NAME': 'nigson-stage', 'SETUP_CALLBACK_URL': 'https://stage.nigson.com/bff/callback',
           'SETUP_PRODUCT_PHASE': '1', 'SETUP_POLICY_REVISION': 'identity-v1', 'SETUP_AUDIT_RETENTION_SECONDS': '604800'}

    def test_realm_policy_is_built_in_container_without_a_ci_blob(self):
        with patch.dict(B.os.environ, self.ENV, clear=True):
            policy = B.realm_settings()
        self.assertEqual(policy['realm'], 'nigson-stage')
        self.assertIn('nigson-bff', {client['clientId'] for client in policy['clients']})

    def test_missing_realm_setting_fails_closed(self):
        environment = dict(self.ENV); del environment['SETUP_CALLBACK_URL']
        with patch.dict(B.os.environ, environment, clear=True), self.assertRaises(ValueError):
            B.realm_settings()

    def test_login_waits_for_unreachable_keycloak_then_succeeds(self):
        class Admin:
            calls = 0
            def login(self, username, password):
                Admin.calls += 1
                if Admin.calls < 3: raise OSError('connection refused')
        sleeps = []
        with patch.dict(B.os.environ, {'SETUP_WAIT_SECONDS': '600'}), patch('builtins.print'):
            B.wait_for_login(Admin(), 'user', 'private-value', sleep=sleeps.append, clock=lambda: 0)
        self.assertEqual((Admin.calls, len(sleeps)), (3, 2))

    def test_rejected_credentials_are_not_retried(self):
        class Admin:
            def login(self, username, password): raise ValueError('ADMIN_HTTP_REJECTED_401')
        with patch.dict(B.os.environ, {'SETUP_WAIT_SECONDS': '600'}), patch('builtins.print'), self.assertRaises(B.SetupPhaseFailure) as caught:
            B.wait_for_login(Admin(), 'user', 'private-value', sleep=self.fail, clock=lambda: 0)
        self.assertNotIn('private-value', B.safe_failure_message(caught.exception))

    def test_unavailable_keycloak_fails_after_deadline(self):
        class Admin:
            def login(self, username, password): raise ValueError('ADMIN_HTTP_REJECTED_503')
        times = iter([0, 0, 1000])
        with patch.dict(B.os.environ, {'SETUP_WAIT_SECONDS': '600'}), patch('builtins.print'), self.assertRaises(B.SetupPhaseFailure):
            B.wait_for_login(Admin(), 'user', 'secret', sleep=lambda _: None, clock=lambda: next(times))


class ManagedEnvironmentTests(unittest.TestCase):
    def test_only_stage_and_prod_run_the_managed_bootstrap(self):
        for environment in ('local', 'test', 'dev', 'qa'):
            with patch.dict(B.os.environ, {'APP_ENV': environment, 'SETUP_MODE': 'realm'}, clear=True):
                with self.assertRaises(ValueError) as raised:
                    B.main()
                self.assertEqual(str(raised.exception), 'FIRST_ACCOUNT_STAGING_ONLY')

    def test_prod_builds_its_own_realm(self):
        env = {'APP_ENV': 'prod', 'SETUP_REALM_NAME': 'nigson-prod', 'SETUP_CALLBACK_URL': 'https://nigson.com/bff/callback',
               'SETUP_PRODUCT_PHASE': '3', 'SETUP_POLICY_REVISION': 'identity-v1', 'SETUP_AUDIT_RETENTION_SECONDS': '604800'}
        with patch.dict(B.os.environ, env, clear=True):
            policy = B.realm_settings()
        self.assertEqual(policy['realm'], 'nigson-prod')
        self.assertTrue(policy['registrationAllowed'])



class MailSettingsTests(unittest.TestCase):
    MAIL = {'SETUP_SMTP_HOST': 'email-smtp.eu-west-1.amazonaws.com', 'SETUP_SMTP_PORT': '587', 'SETUP_SMTP_FROM': 'no-reply@nigson.com',
            'SETUP_SMTP_USER': 'AKIASYNTHETICUSER01', 'SETUP_SMTP_PASSWORD': 'synthetic-smtp-password-value'}

    def test_starttls_authenticated_sender(self):
        with patch.dict(B.os.environ, self.MAIL, clear=True):
            smtp = B.mail_settings()
        self.assertEqual((smtp['host'], smtp['port'], smtp['from'], smtp['fromDisplayName']), ('email-smtp.eu-west-1.amazonaws.com', '587', 'no-reply@nigson.com', 'Nigson'))
        self.assertEqual((smtp['starttls'], smtp['ssl'], smtp['auth']), ('true', 'false', 'true'))

    def test_missing_or_invalid_settings_fail_closed(self):
        for change in [{'SETUP_SMTP_PASSWORD': ''}, {'SETUP_SMTP_PORT': '25'}, {'SETUP_SMTP_FROM': 'nigson'}, {'SETUP_SMTP_HOST': 'http://x'}, {'SETUP_SMTP_PASSWORD': 'short'}]:
            with self.subTest(change=list(change)), patch.dict(B.os.environ, {**self.MAIL, **change}, clear=True):
                with self.assertRaises(ValueError):
                    B.mail_settings()

    def test_realm_setup_requires_mail_before_contacting_keycloak(self):
        env = {'APP_ENV': 'stage', 'SETUP_MODE': 'realm', 'SETUP_REALM_NAME': 'nigson-stage', 'SETUP_CALLBACK_URL': 'https://stage.nigson.com/bff/callback',
               'SETUP_PRODUCT_PHASE': '3', 'SETUP_POLICY_REVISION': 'identity-v1', 'SETUP_AUDIT_RETENTION_SECONDS': '604800'}
        with patch.dict(B.os.environ, env, clear=True), patch.object(B, 'Admin') as admin:
            with self.assertRaises(B.SetupPhaseFailure) as raised:
                B.main()
        self.assertEqual(raised.exception.phase, 'mail_settings')
        admin.assert_not_called()

    def test_realm_setup_sends_the_smtp_server_with_the_policy(self):
        env = {'APP_ENV': 'prod', 'SETUP_MODE': 'realm', 'SETUP_REALM_NAME': 'nigson-prod', 'SETUP_CALLBACK_URL': 'https://nigson.com/bff/callback',
               'SETUP_PRODUCT_PHASE': '3', 'SETUP_POLICY_REVISION': 'identity-v1', 'SETUP_AUDIT_RETENTION_SECONDS': '604800',
               'SETUP_ADMIN_ORIGIN': 'https://identity-admin.nigson.com', 'SETUP_BOOTSTRAP_USER': 'nigson-bootstrap', 'SETUP_BOOTSTRAP_PASSWORD': 'x' * 40,
               **{'SETUP_CLIENT_' + c: 's' * 40 for c in ('BFF', 'COMMERCE', 'EXPERIENCE', 'INTEGRATION')}, **self.MAIL}
        with patch.dict(B.os.environ, env, clear=True), patch.object(B, 'Admin') as admin, patch.object(B, 'wait_for_login'):
            B.main()
        policy = admin.return_value.provision.call_args.args[0]
        self.assertTrue(policy['verifyEmail'])
        self.assertEqual(policy['smtpServer']['from'], 'no-reply@nigson.com')
