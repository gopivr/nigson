"""First-admin grant: input validation, safe failures and (opt-in) real PostgreSQL behaviour.

Set NIGSON_GRANT_TEST_PORT to a loopback-only, disposable PostgreSQL whose `nigson`
database carries the comment nigson-isolated-grant-test. The test creates only the
three commerce tables the grant touches, with the application's constraints.
"""
import os
from pathlib import Path
import sys
import threading
import unittest
import unittest.mock
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/identity'))
import psycopg
import grant_first_admin as G

ISSUER = 'https://auth.stage.synthetic.test/realms/nigson-stage'
SUBJECT = '3f2b8c1e-5d4a-4b6f-9e7d-0a1b2c3d4e5f'


class ValidationTests(unittest.TestCase):
    def test_accepts_canonical_input_and_orders_roles(self):
        subject, roles = G.validate(ISSUER, SUBJECT, 'FINANCE,ADMIN,CONTENT_PUBLISHER', 'First stage administrator')
        self.assertEqual(subject, SUBJECT)
        self.assertEqual(roles, ('ADMIN', 'CONTENT_PUBLISHER', 'FINANCE'))

    def test_rejects_unsafe_input(self):
        cases = [
            (ISSUER, 'admin@example.com', 'ADMIN', 'a valid reason', 'GRANT_SUBJECT_INVALID'),
            (ISSUER, str(uuid.UUID(int=0)), 'ADMIN', 'a valid reason', 'GRANT_SUBJECT_INVALID'),
            (ISSUER, SUBJECT.upper(), 'ADMIN', 'a valid reason', 'GRANT_SUBJECT_INVALID'),
            ('http://auth.example/realms/nigson-stage', SUBJECT, 'ADMIN', 'a valid reason', 'GRANT_ISSUER_INVALID'),
            (ISSUER, SUBJECT, 'FINANCE', 'a valid reason', 'GRANT_ROLES_INVALID'),
            (ISSUER, SUBJECT, 'ADMIN,CUSTOMER', 'a valid reason', 'GRANT_ROLES_INVALID'),
            (ISSUER, SUBJECT, 'ADMIN,ADMIN', 'a valid reason', 'GRANT_ROLES_INVALID'),
            (ISSUER, SUBJECT, 'ADMIN', 'short', 'GRANT_REASON_INVALID'),
            (ISSUER, SUBJECT, 'ADMIN', 'line one\nline two', 'GRANT_REASON_INVALID'),
        ]
        for issuer, subject, roles, reason, code in cases:
            with self.subTest(code=code, subject=subject, roles=roles):
                with self.assertRaises(G.GrantFailure) as raised:
                    G.validate(issuer, subject, roles, reason)
                self.assertEqual(str(raised.exception), code)

    def test_environment_and_target_fail_closed(self):
        base = dict(APP_ENV='stage', GRANT_DATABASE_HOST='db.synthetic.eu-west-1.rds.amazonaws.com', GRANT_DATABASE_USER='u',
                    GRANT_DATABASE_PASSWORD='p', GRANT_DB_CA_PEM='ca', GRANT_ISSUER=ISSUER, GRANT_SUBJECT=SUBJECT,
                    GRANT_ROLES='ADMIN', GRANT_REASON='a valid reason')
        for change, code in [({'APP_ENV': 'local'}, 'GRANT_ENVIRONMENT_REJECTED'),
                             ({'GRANT_DATABASE_HOST': 'localhost'}, 'GRANT_DATABASE_TARGET_REJECTED'),
                             ({'GRANT_REASON': ''}, 'GRANT_CONFIGURATION_REQUIRED')]:
            with self.subTest(code=code), unittest.mock.patch.dict(os.environ, {**base, **change}, clear=True):
                with self.assertRaises(G.GrantFailure) as raised:
                    G.request_from_environment()
                self.assertEqual(str(raised.exception), code)

    def test_failure_messages_never_include_database_text(self):
        error = psycopg.OperationalError('connection to server at "secret-host" failed: password=hunter2')
        self.assertEqual(G.failure_message(error), 'FIRST_ADMIN_GRANT_FAILED category=DATABASE_ERROR sqlstate=NONE')
        self.assertEqual(G.failure_message(RuntimeError('customer@example.com')), 'FIRST_ADMIN_GRANT_FAILED category=UNCLASSIFIED')
        self.assertEqual(G.failure_message(G.GrantFailure('FIRST_ADMIN_ALREADY_EXISTS')),
                         'FIRST_ADMIN_GRANT_FAILED category=FIRST_ADMIN_ALREADY_EXISTS')


SCHEMA = """
DROP SCHEMA IF EXISTS commerce CASCADE;
CREATE SCHEMA commerce;
CREATE TABLE commerce.party (
  id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), created_by varchar(200) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by varchar(200) NOT NULL, version bigint NOT NULL DEFAULT 0,
  identity_subject varchar(200) NOT NULL, identity_issuer varchar(500) NOT NULL, email varchar(254) NOT NULL,
  display_name varchar(160) NOT NULL, status varchar(20) NOT NULL DEFAULT 'ACTIVE',
  CHECK (status IN ('ACTIVE','SUSPENDED','ANONYMIZED')));
CREATE TABLE commerce.staff_role_assignment (
  id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), created_by varchar(200) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by varchar(200) NOT NULL, version bigint NOT NULL DEFAULT 0,
  party_id uuid NOT NULL REFERENCES commerce.party(id), role varchar(30) NOT NULL,
  granted_by uuid NOT NULL REFERENCES commerce.party(id), revoked_at timestamptz,
  CHECK (role IN ('ADMIN','CONTENT_EDITOR','CONTENT_PUBLISHER','SALES','OPERATIONS','FINANCE','ANALYST')));
CREATE UNIQUE INDEX staff_role_assignment_party_id_role_uq ON commerce.staff_role_assignment (party_id,role) WHERE revoked_at IS NULL;
CREATE TABLE commerce.audit_record (
  id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), created_by varchar(200) NOT NULL,
  actor_subject varchar(200) NOT NULL, actor_kind varchar(20) NOT NULL, action varchar(100) NOT NULL,
  resource_type varchar(80) NOT NULL, resource_id uuid NOT NULL, occurred_at timestamptz NOT NULL,
  correlation_id uuid NOT NULL, ip_hash char(64), reason varchar(500), old_value jsonb, new_value jsonb,
  CHECK (actor_kind IN ('USER','SERVICE','SYSTEM')));
"""


@unittest.skipUnless(os.environ.get('NIGSON_GRANT_TEST_PORT'), 'isolated PostgreSQL test port not supplied')
class PostgreSQLGrantTests(unittest.TestCase):
    def connect(self, **kwargs):
        return psycopg.connect(host='127.0.0.1', port=int(os.environ['NIGSON_GRANT_TEST_PORT']), dbname='nigson',
                               user=os.environ.get('NIGSON_GRANT_TEST_USER', 'postgres'), **kwargs)

    def setUp(self):
        with self.connect(autocommit=True) as connection:
            marker = connection.execute("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()").fetchone()
            if marker != ('nigson-isolated-grant-test',):
                raise RuntimeError('Isolated test database marker required')
            connection.execute(SCHEMA)

    def party(self, subject=SUBJECT, status='ACTIVE'):
        party = uuid.uuid4()
        with self.connect(autocommit=True) as connection:
            connection.execute("INSERT INTO commerce.party(id,created_by,updated_by,identity_subject,identity_issuer,email,display_name,status) "
                               "VALUES (%s,'t','t',%s,%s,'synthetic@example.test','Synthetic',%s)", (party, subject, ISSUER, status))
        return party

    def state(self):
        with self.connect() as connection:
            roles = connection.execute('SELECT party_id, role FROM commerce.staff_role_assignment WHERE revoked_at IS NULL ORDER BY role').fetchall()
            audits = connection.execute("SELECT actor_kind, action, resource_type, reason, new_value FROM commerce.audit_record ORDER BY new_value->>'role'").fetchall()
            versions = dict(connection.execute('SELECT id, version FROM commerce.party').fetchall())
        return roles, audits, versions

    def test_grants_roles_audits_and_bumps_version_in_one_transaction(self):
        party = self.party()
        with self.connect() as connection:
            G.grant(connection, ISSUER, SUBJECT, ('ADMIN', 'FINANCE'))
        roles, audits, versions = self.state()
        self.assertEqual(roles, [(party, 'ADMIN'), (party, 'FINANCE')])
        self.assertEqual(audits, [('SYSTEM', 'STAFF_ROLE_GRANT', 'STAFF_ROLE', 'OPERATOR_REQUEST', {'role': 'ADMIN', 'redacted': True}),
                                  ('SYSTEM', 'STAFF_ROLE_GRANT', 'STAFF_ROLE', 'OPERATOR_REQUEST', {'role': 'FINANCE', 'redacted': True})])
        self.assertEqual(versions[party], 1)

    def test_refuses_when_an_active_admin_exists(self):
        self.party()
        with self.connect() as connection:
            G.grant(connection, ISSUER, SUBJECT, ('ADMIN',))
        other = str(uuid.uuid4())
        self.party(subject=other)
        before = self.state()
        with self.connect() as connection, self.assertRaises(G.GrantFailure) as raised:
            G.grant(connection, ISSUER, other, ('ADMIN',))
        self.assertEqual(str(raised.exception), 'FIRST_ADMIN_ALREADY_EXISTS')
        self.assertEqual(self.state(), before)

    def test_admin_of_a_suspended_party_does_not_block(self):
        suspended = self.party(subject=str(uuid.uuid4()), status='SUSPENDED')
        with self.connect(autocommit=True) as connection:
            connection.execute("INSERT INTO commerce.staff_role_assignment(id,created_by,updated_by,party_id,role,granted_by) VALUES (%s,'t','t',%s,'ADMIN',%s)",
                               (uuid.uuid4(), suspended, suspended))
        party = self.party()
        with self.connect() as connection:
            G.grant(connection, ISSUER, SUBJECT, ('ADMIN',))
        self.assertIn((party, 'ADMIN'), self.state()[0])

    def test_requires_an_existing_active_party(self):
        self.party(status='SUSPENDED')
        with self.connect() as connection, self.assertRaises(G.GrantFailure) as raised:
            G.grant(connection, ISSUER, SUBJECT, ('ADMIN',))
        self.assertEqual(str(raised.exception), 'FIRST_ADMIN_PARTY_NOT_FOUND')
        with self.connect() as connection, self.assertRaises(G.GrantFailure):
            G.grant(connection, 'https://auth.other.test/realms/nigson-stage', SUBJECT, ('ADMIN',))
        self.assertEqual(self.state()[0], [])

    def test_failure_mid_transaction_leaves_nothing(self):
        self.party()
        with self.connect(autocommit=True) as connection:
            connection.execute("ALTER TABLE commerce.audit_record ADD CONSTRAINT synthetic_fail CHECK (action <> 'STAFF_ROLE_GRANT')")
        with self.connect() as connection, self.assertRaises(psycopg.errors.CheckViolation):
            G.grant(connection, ISSUER, SUBJECT, ('ADMIN',))
        roles, audits, versions = self.state()
        self.assertEqual((roles, audits, list(versions.values())), ([], [], [0]))

    def test_concurrent_runs_produce_exactly_one_admin(self):
        self.party()
        second = str(uuid.uuid4())
        self.party(subject=second)
        outcomes, barrier = [], threading.Barrier(2)

        def run(subject):
            with self.connect() as connection:
                barrier.wait()
                try:
                    G.grant(connection, ISSUER, subject, ('ADMIN',))
                    outcomes.append('granted')
                except G.GrantFailure as failure:
                    outcomes.append(str(failure))
        threads = [threading.Thread(target=run, args=(s,)) for s in (SUBJECT, second)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(sorted(outcomes), ['FIRST_ADMIN_ALREADY_EXISTS', 'granted'])
        self.assertEqual(len([r for r in self.state()[0] if r[1] == 'ADMIN']), 1)


if __name__ == '__main__':
    unittest.main()
