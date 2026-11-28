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
