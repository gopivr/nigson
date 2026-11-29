"""Opt-in isolated PostgreSQL 18 privilege checks; never uses application/RDS DSNs.

Set NIGSON_BOOTSTRAP_TEST_PORT to a loopback-only PostgreSQL 18 test container.
Its nigson database must be marked with comment nigson-isolated-bootstrap-test.
Connections deliberately disable TLS only in this isolated test adapter.
"""
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'scripts/identity'))
import psycopg
import bootstrap_runtime as B
import database as I


@unittest.skipUnless(os.environ.get('NIGSON_BOOTSTRAP_TEST_PORT'),'isolated PostgreSQL test port not supplied')
class PostgreSQLBootstrapPrivilegesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.port=int(os.environ['NIGSON_BOOTSTRAP_TEST_PORT'])
        cls.connect=staticmethod(psycopg.connect)
        with cls.connect(host='127.0.0.1',port=cls.port,dbname='nigson',user='postgres',autocommit=True) as connection:
            if connection.execute("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()").fetchone()!=('nigson-isolated-bootstrap-test',):
                raise RuntimeError('Isolated test database marker required')
            if not 180000<=int(connection.execute('SHOW server_version_num').fetchone()[0])<190000:
                raise RuntimeError('PostgreSQL 18 test instance required')
            if not connection.execute("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='provisioning_test')").fetchone()[0]:
                connection.execute('CREATE ROLE provisioning_test LOGIN CREATEDB CREATEROLE NOSUPERUSER')
            connection.execute('ALTER DATABASE nigson OWNER TO provisioning_test')
        cls.credentials={'nigson_'+owner+'_'+kind:'synthetic-isolated-password'
                         for owner in ['commerce','experience','integration'] for kind in ['migrator','app']}

    def local_connect(self,*args,**kwargs):
        values=psycopg.conninfo.conninfo_to_dict(args[0]) if args else {}
        values.update(kwargs)
        for key in ['sslrootcert','sslmode']:values.pop(key,None)
        values.update(host='127.0.0.1',port=self.port,sslmode='disable')
        return self.connect(**values)

    def provision(self):
        with patch.object(psycopg,'connect',side_effect=self.local_connect):
            B.database_roles('isolated.rds.amazonaws.com','provisioning_test','synthetic','/synthetic/ca',
                             ['commerce','experience','integration'],self.credentials)
            I.bootstrap('host=isolated.rds.amazonaws.com dbname=postgres user=provisioning_test password=synthetic sslmode=verify-full sslrootcert=/synthetic/ca',
                        'synthetic-identity-password','stage')

    def test_non_superuser_bootstrap_is_idempotent_and_leaves_no_owner_access(self):
        self.provision();self.provision()
        with self.connect(host='127.0.0.1',port=self.port,dbname='nigson',user='provisioning_test') as connection:
            for owner in ['commerce','experience','integration']:
                role='nigson_'+owner+'_migrator'
                self.assertEqual(connection.execute('SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname=%s',(owner,)).fetchone(),(role,))
                self.assertEqual(connection.execute("SELECT pg_has_role(current_user,%s,'SET'),pg_has_role(current_user,%s,'USAGE')",(role,role)).fetchone(),(False,False))
            self.assertEqual(connection.execute("SELECT count(*) FROM pg_auth_members WHERE grantor='provisioning_test'::regrole").fetchone(),(0,))
        with self.connect(host='127.0.0.1',port=self.port,dbname='nigson',user='nigson_commerce_app') as connection:
            self.assertEqual(connection.execute("SELECT has_schema_privilege(current_user,'commerce','USAGE'),has_schema_privilege(current_user,'commerce','CREATE'),has_schema_privilege(current_user,'experience','USAGE')").fetchone(),(True,False,False))
            self.assertEqual(connection.execute('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user').fetchone(),(False,False,False,False))

    def test_prior_grant_options_are_restored(self):
        self.provision()
        with self.connect(host='127.0.0.1',port=self.port,dbname='nigson',user='provisioning_test') as connection:
            connection.execute('GRANT nigson_commerce_migrator TO provisioning_test WITH ADMIN FALSE, INHERIT TRUE, SET FALSE')
            with I.temporary_owner_membership(connection,'nigson_commerce_migrator'):
                self.assertEqual(connection.execute("SELECT pg_has_role(current_user,'nigson_commerce_migrator','SET')").fetchone(),(True,))
            self.assertEqual(connection.execute("SELECT admin_option,inherit_option,set_option FROM pg_auth_members WHERE roleid='nigson_commerce_migrator'::regrole AND grantor=current_user::regrole").fetchone(),(False,True,False))
            connection.execute('REVOKE nigson_commerce_migrator FROM provisioning_test GRANTED BY provisioning_test')

    def test_sql_failure_rolls_back_temporary_membership(self):
        self.provision()
        with self.assertRaises(psycopg.errors.DivisionByZero):
            with self.connect(host='127.0.0.1',port=self.port,dbname='nigson',user='provisioning_test') as connection:
                with I.temporary_owner_membership(connection,'nigson_commerce_migrator'):
                    connection.execute('SELECT 1/0')
        with self.connect(host='127.0.0.1',port=self.port,dbname='nigson',user='provisioning_test') as connection:
            self.assertEqual(connection.execute("SELECT pg_has_role(current_user,'nigson_commerce_migrator','SET')").fetchone(),(False,))
