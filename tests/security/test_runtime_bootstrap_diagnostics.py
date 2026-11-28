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
