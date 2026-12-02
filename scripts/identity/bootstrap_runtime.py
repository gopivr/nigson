"""Private one-shot database/realm provisioning. ECS supplies all secret values."""
import base64
import errno
import json
import os
import re
from pathlib import Path
import tempfile
import time
import zlib
import psycopg
from psycopg import sql
from admin import Admin
from database import bootstrap as identity_database, temporary_owner_membership
from realm_policy import realm_policy



SAFE_FAILURE_CODES = {
    'RUNTIME_SETUP_CONFIGURATION_REQUIRED', 'RUNTIME_DATABASE_TARGET_REJECTED',
    'POSTGRESQL_18_REQUIRED', 'OWNER_ROLE_PRIVILEGE_DRIFT', 'OWNER_SCHEMA_DRIFT',
    'APPROVED_PGVECTOR_VERSION_REQUIRED', 'OWNER_LOGIN_REJECTED', 'FIRST_ACCOUNT_STAGING_ONLY',
    'UNEXPECTED_REALM', 'UNEXPECTED_SETUP_MODE', 'IDENTITY_DATABASE_INPUT_REQUIRED',
    'VERIFIED_IDENTITY_DATABASE_TLS_REQUIRED', 'DEDICATED_IDENTITY_BOOTSTRAP_REQUIRED',
    'IDENTITY_ROLE_PRIVILEGE_DRIFT', 'IDENTITY_DATABASE_OWNER_DRIFT',
}


def failure_category(error):
    if isinstance(error, ValueError) and str(error) in SAFE_FAILURE_CODES:
        return str(error)
    if isinstance(error, json.JSONDecodeError):
        return 'CONFIGURATION_JSON_INVALID'
    if isinstance(error, PermissionError):
        return 'FILESYSTEM_PERMISSION_DENIED'
    if isinstance(error, FileNotFoundError):
        return 'TEMPORARY_DIRECTORY_UNAVAILABLE' if error.errno == errno.ENOENT else 'CONFIGURATION_FILE_NOT_FOUND'
    if isinstance(error, OSError):
        if error.errno == errno.EROFS:
            return 'FILESYSTEM_READ_ONLY'
        if error.errno == errno.ENOSPC:
            return 'EPHEMERAL_STORAGE_FULL'
    if isinstance(error, TypeError):
        return 'CONFIGURATION_TYPE_INVALID'
    if isinstance(error, KeyError):
        return 'CONFIGURATION_KEY_MISSING'
    if isinstance(error, psycopg.Error):
        state = error.sqlstate
        categories = {'42501':'DATABASE_INSUFFICIENT_PRIVILEGE', '28P01':'DATABASE_AUTHENTICATION_FAILED',
                      '28000':'DATABASE_AUTHORIZATION_FAILED', '3D000':'DATABASE_NOT_FOUND',
                      '42P04':'DATABASE_ALREADY_EXISTS', '42710':'DATABASE_OBJECT_ALREADY_EXISTS',
                      '3F000':'DATABASE_SCHEMA_NOT_FOUND', '23505':'DATABASE_UNIQUE_VIOLATION',
                      '40P01':'DATABASE_DEADLOCK', '40001':'DATABASE_SERIALIZATION_FAILURE'}
        if state in categories:
            return categories[state] + ' SQLSTATE=' + state
        # Connection failures often have no SQLSTATE. Never print libpq error text.
        if isinstance(error, psycopg.OperationalError):
            return 'DATABASE_CONNECTION_FAILED'
        return 'DATABASE_OPERATION_FAILED'
    return 'UNCLASSIFIED_SETUP_FAILURE'


class SetupPhaseFailure(Exception):
    def __init__(self, phase, category):
        self.phase, self.category = phase, category


def run_phase(phase, operation, *args, **kwargs):
    print('RUNTIME_SETUP_PHASE=' + phase, flush=True)
    try:
        return operation(*args, **kwargs)
    except Exception as error:
        raise SetupPhaseFailure(phase, failure_category(error)) from None


def safe_failure_message(error):
    if isinstance(error, SetupPhaseFailure):
        return 'RUNTIME_PROVISIONING_FAILED phase=' + error.phase + ' category=' + error.category
    return 'RUNTIME_PROVISIONING_FAILED phase=configuration category=' + failure_category(error)


def required(name):
    value=os.environ.get(name,'')
    if not value:raise ValueError('RUNTIME_SETUP_CONFIGURATION_REQUIRED')
    return value


def database_roles(host, user, password, ca, owners, credentials):
    if not host.endswith('.rds.amazonaws.com') or set(owners)-{'commerce','experience','integration','ai'}:
        raise ValueError('RUNTIME_DATABASE_TARGET_REJECTED')
    connection_args=dict(host=host,port=5432,dbname='nigson',sslmode='verify-full',sslrootcert=ca,connect_timeout=10)
    with psycopg.connect(**connection_args,user=user,password=password) as connection:
        connection.execute("SELECT pg_advisory_xact_lock(hashtext('nigson-initial-owner-bootstrap'))")
        if not 180000<=int(connection.execute('SHOW server_version_num').fetchone()[0])<190000:raise ValueError('POSTGRESQL_18_REQUIRED')
        connection.execute('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
        for owner in owners:
            for suffix in ['migrator','app','audit']:
                role='nigson_'+owner+'_'+suffix
                existing=connection.execute('SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=%s',(role,)).fetchone()
                if existing and any(existing):raise ValueError('OWNER_ROLE_PRIVILEGE_DRIFT')
                if not existing:
                    if suffix=='audit':connection.execute(sql.SQL('CREATE ROLE {} NOLOGIN').format(sql.Identifier(role)))
                    else:connection.execute(sql.SQL('CREATE ROLE {} LOGIN PASSWORD {} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS').format(sql.Identifier(role),sql.Literal(credentials[role])))
                connection.execute(sql.SQL('ALTER ROLE {} SET search_path={}').format(sql.Identifier(role),sql.Identifier(owner)))
        for owner in owners:
            with temporary_owner_membership(connection, 'nigson_'+owner+'_migrator'):
                current=connection.execute('SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname=%s',(owner,)).fetchone()
                if current and current[0]!='nigson_'+owner+'_migrator':raise ValueError('OWNER_SCHEMA_DRIFT')
                connection.execute(sql.SQL('CREATE SCHEMA IF NOT EXISTS {} AUTHORIZATION {}').format(sql.Identifier(owner),sql.Identifier('nigson_'+owner+'_migrator')))
                connection.execute(sql.SQL('REVOKE ALL ON SCHEMA {} FROM PUBLIC').format(sql.Identifier(owner)))
                for suffix in ['app','audit']:
                    role='nigson_'+owner+'_'+suffix
                    connection.execute(sql.SQL('REVOKE ALL ON SCHEMA {} FROM {}').format(sql.Identifier(owner),sql.Identifier(role)))
                    connection.execute(sql.SQL('GRANT USAGE ON SCHEMA {} TO {}').format(sql.Identifier(owner),sql.Identifier(role)))
                for other in owners:
                    if owner!=other:
                        for suffix in ['migrator','app','audit']:
                            connection.execute(sql.SQL('REVOKE ALL ON SCHEMA {} FROM {}').format(sql.Identifier(owner),sql.Identifier('nigson_'+other+'_'+suffix)))
        if 'ai' in owners:
            with temporary_owner_membership(connection, 'nigson_ai_migrator'):
                connection.execute('CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA ai')
                if connection.execute("SELECT extversion FROM pg_extension WHERE extname='vector' AND extnamespace='ai'::regnamespace").fetchone()!=('0.8.2',):raise ValueError('APPROVED_PGVECTOR_VERSION_REQUIRED')
    # Existing passwords are verified, never implicitly rotated.
    for role,value in credentials.items():
        with psycopg.connect(**connection_args,user=role,password=value) as connection:
            if connection.execute('SELECT current_user').fetchone()[0]!=role:raise ValueError('OWNER_LOGIN_REJECTED')


def realm_settings():
    """Use an explicit compressed policy, or build it in-container from deployment settings."""
    encoded=os.environ.get('SETUP_REALM_POLICY','')
    if encoded:
        return json.loads(zlib.decompress(base64.b64decode(encoded)))
    return realm_policy(required('SETUP_REALM_NAME'), required('SETUP_CALLBACK_URL'), int(required('SETUP_PRODUCT_PHASE')),
                        required('SETUP_POLICY_REVISION'), required('APP_ENV'), int(required('SETUP_AUDIT_RETENTION_SECONDS')))


EMAIL=re.compile(r'[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+')
HOST=re.compile(r'[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}')


def mail_settings():
    """Realm SMTP server for verification email: STARTTLS with authentication, values from deployment settings."""
    host,port,sender=required('SETUP_SMTP_HOST'),required('SETUP_SMTP_PORT'),required('SETUP_SMTP_FROM')
    user,password=required('SETUP_SMTP_USER'),required('SETUP_SMTP_PASSWORD')
    if not HOST.fullmatch(host) or port!='587' or not EMAIL.fullmatch(sender) or not 1<=len(user)<=128 or not 16<=len(password)<=256 or any(ord(c)<33 for c in user+password):
        raise ValueError('SMTP_SETTINGS_INVALID')
    return {'host':host,'port':port,'from':sender,'fromDisplayName':os.environ.get('SETUP_SMTP_FROM_NAME','Nigson')[:64],'starttls':'true','ssl':'false','auth':'true','user':user,'password':password}


def wait_for_login(admin, username, password, sleep=time.sleep, clock=time.monotonic):
    """Keycloak may still be starting beside this sidecar: retry only unreachable or 5xx admin responses."""
    print('RUNTIME_SETUP_PHASE=realm_login', flush=True)
    deadline=clock()+int(os.environ.get('SETUP_WAIT_SECONDS','0') or '0')
    while True:
        try:
            return admin.login(username, password)
        except Exception as error:
            transient=isinstance(error, OSError) or (isinstance(error, ValueError) and str(error).startswith('ADMIN_HTTP_REJECTED_5'))
            if not transient or clock()>=deadline:
                raise SetupPhaseFailure('realm_login', failure_category(error)) from None
            sleep(10)


def main():
    environment=required('APP_ENV')
    # The managed cloud runtime: staging and production (each with its own nigson-<env> realm).
    if environment not in ('stage','prod'):raise ValueError('FIRST_ACCOUNT_STAGING_ONLY')
    mode=required('SETUP_MODE')
    if mode=='database':
        with run_phase('temporary_storage', tempfile.TemporaryDirectory, dir='/tmp') as folder:
            ca=Path(folder)/'rds.pem';ca.write_text(required('SETUP_DB_CA_PEM'));ca.chmod(0o600)
            owners=json.loads(required('SETUP_OWNERS'))
            credentials={'nigson_'+owner+'_'+kind:required('SETUP_'+owner.upper()+'_'+kind.upper()+'_PASSWORD') for owner in owners for kind in ['migrator','app']}
            run_phase('owner_database', database_roles, required('SETUP_DATABASE_HOST'),required('SETUP_DATABASE_ADMIN_USER'),required('SETUP_DATABASE_ADMIN_PASSWORD'),str(ca),owners,credentials)
            dsn=psycopg.conninfo.make_conninfo(host=required('SETUP_IDENTITY_DATABASE_HOST'),port=5432,dbname='postgres',user=required('SETUP_IDENTITY_ADMIN_USER'),password=required('SETUP_IDENTITY_ADMIN_PASSWORD'),sslmode='verify-full',sslrootcert=str(ca))
            run_phase('identity_database', identity_database, dsn,required('SETUP_IDENTITY_OWNER_PASSWORD'),environment)
    elif mode=='realm':
        policy=run_phase('realm_policy', realm_settings)
        if policy.get('realm')!='nigson-'+environment:raise ValueError('UNEXPECTED_REALM')
        # Verification email needs a working sender; refuse to require it without one.
        if policy.get('verifyEmail'):policy={**policy,'smtpServer':run_phase('mail_settings', mail_settings)}
        secrets={client['clientId']:required('SETUP_CLIENT_'+client['clientId'].removeprefix('nigson-').upper()) for client in policy['clients']}
        admin=Admin(required('SETUP_ADMIN_ORIGIN'),None)
        wait_for_login(admin, required('SETUP_BOOTSTRAP_USER'), required('SETUP_BOOTSTRAP_PASSWORD'))
        run_phase('realm_provision', admin.provision, policy,secrets,required('SETUP_ADMIN_ORIGIN'))
    else:raise ValueError('UNEXPECTED_SETUP_MODE')
    print('RUNTIME_'+mode.upper()+'_PROVISIONED')


if __name__=='__main__':
    try:main()
    except Exception as error:raise SystemExit(safe_failure_message(error)) from None
