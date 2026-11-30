"""One-shot, audited grant of the first Commerce staff administrator.

Runs as an ECS task with the Commerce runtime database role. It grants roles only
when no ACTIVE party holds an unrevoked ADMIN assignment, and only to the existing
ACTIVE party bound to the explicit Keycloak issuer/subject (the user must have
signed in once). Role grants, audit records and the Party version change commit in
one transaction, serialized with the application's role-change advisory lock.
"""
import os
from pathlib import Path
import re
import tempfile
import uuid

import psycopg

ROLE_CHANGE_LOCK = 711938201104  # JdbcStaffRepository.serializeChanges
STAFF_ROLES = ('ADMIN', 'CONTENT_EDITOR', 'CONTENT_PUBLISHER', 'SALES', 'OPERATIONS', 'FINANCE', 'ANALYST')
ACTOR = 'first-admin-provisioner'
SAFE_FAILURES = {
    'GRANT_CONFIGURATION_REQUIRED', 'GRANT_ENVIRONMENT_REJECTED', 'GRANT_DATABASE_TARGET_REJECTED',
    'GRANT_SUBJECT_INVALID', 'GRANT_ISSUER_INVALID', 'GRANT_ROLES_INVALID', 'GRANT_REASON_INVALID',
    'FIRST_ADMIN_ALREADY_EXISTS', 'FIRST_ADMIN_PARTY_NOT_FOUND', 'FIRST_ADMIN_VERIFICATION_FAILED',
}


class GrantFailure(Exception):
    pass


def required(name):
    value = os.environ.get(name, '')
    if not value:
        raise GrantFailure('GRANT_CONFIGURATION_REQUIRED')
    return value


def request_from_environment():
    if required('APP_ENV') not in ('stage', 'prod'):
        raise GrantFailure('GRANT_ENVIRONMENT_REJECTED')
    host = required('GRANT_DATABASE_HOST')
    if not host.endswith('.rds.amazonaws.com'):
        raise GrantFailure('GRANT_DATABASE_TARGET_REJECTED')
    return dict(host=host, user=required('GRANT_DATABASE_USER'), password=required('GRANT_DATABASE_PASSWORD'),
                ca_pem=required('GRANT_DB_CA_PEM'), issuer=required('GRANT_ISSUER'), subject=required('GRANT_SUBJECT'),
                roles=required('GRANT_ROLES'), reason=required('GRANT_REASON'))


def validate(issuer, subject, roles, reason):
    """Return the canonical subject and ordered role tuple, or raise a safe failure."""
    try:
        parsed = uuid.UUID(subject)
    except ValueError:
        raise GrantFailure('GRANT_SUBJECT_INVALID') from None
    if parsed.int == 0 or str(parsed) != subject:
        raise GrantFailure('GRANT_SUBJECT_INVALID')
    if not re.fullmatch(r'https://[a-z0-9.-]+/realms/[a-z][a-z0-9-]{1,62}', issuer):
        raise GrantFailure('GRANT_ISSUER_INVALID')
    names = [role.strip() for role in roles.split(',') if role.strip()]
    if 'ADMIN' not in names or len(set(names)) != len(names) or set(names) - set(STAFF_ROLES):
        raise GrantFailure('GRANT_ROLES_INVALID')
    if not 10 <= len(reason.strip()) <= 500 or any(ord(c) < 32 for c in reason):
        raise GrantFailure('GRANT_REASON_INVALID')
    return str(parsed), tuple(role for role in STAFF_ROLES if role in names)


def grant(connection, issuer, subject, roles):
    """Grant roles in one transaction. Returns (party_id, correlation_id)."""
    correlation = uuid.uuid4()
    with connection.transaction():
        connection.execute("SET LOCAL lock_timeout = '5s'")
        connection.execute('SELECT pg_advisory_xact_lock(%s::bigint)', (ROLE_CHANGE_LOCK,))
        admins = connection.execute(
            "SELECT count(*) FROM commerce.staff_role_assignment r JOIN commerce.party p ON p.id = r.party_id "
            "WHERE r.role = 'ADMIN' AND r.revoked_at IS NULL AND p.status = 'ACTIVE'").fetchone()[0]
        if admins:
            raise GrantFailure('FIRST_ADMIN_ALREADY_EXISTS')
        parties = connection.execute(
            "SELECT id FROM commerce.party WHERE identity_issuer = %s AND identity_subject = %s AND status = 'ACTIVE' "
            "ORDER BY id FOR UPDATE", (issuer, subject)).fetchall()
        if len(parties) != 1:
            raise GrantFailure('FIRST_ADMIN_PARTY_NOT_FOUND')
        party = parties[0][0]
        for role in roles:
            assignment = uuid.uuid4()
            # A revoked historical row is kept; only unrevoked rows are unique per role.
            connection.execute(
                'INSERT INTO commerce.staff_role_assignment(id, created_by, updated_by, party_id, role, granted_by) '
                'VALUES (%s, %s, %s, %s, %s, %s)', (assignment, ACTOR, ACTOR, party, role, party))
            # Same shape as the application's STAFF_ROLE_GRANT audit; free text is not stored.
            connection.execute(
                'INSERT INTO commerce.audit_record(id, created_by, actor_subject, actor_kind, action, resource_type, '
                'resource_id, occurred_at, correlation_id, reason, new_value) '
                "VALUES (%s, %s, %s, 'SYSTEM', 'STAFF_ROLE_GRANT', 'STAFF_ROLE', %s, now(), %s, 'OPERATOR_REQUEST', "
                "jsonb_build_object('role', %s::text, 'redacted', true))",
                (uuid.uuid4(), ACTOR, ACTOR, assignment, correlation, role))
        # Party version changes with its role set, as for API-012, so stale ETags fail.
        connection.execute("UPDATE commerce.party SET version = version + 1, updated_at = now(), updated_by = %s WHERE id = %s",
                           (ACTOR, party))
        granted = {row[0] for row in connection.execute(
            'SELECT role FROM commerce.staff_role_assignment WHERE party_id = %s AND revoked_at IS NULL', (party,))}
        if not set(roles) <= granted:
            raise GrantFailure('FIRST_ADMIN_VERIFICATION_FAILED')
    return party, correlation


def main():
    request = request_from_environment()
    subject, roles = validate(request['issuer'], request['subject'], request['roles'], request['reason'])
    with tempfile.TemporaryDirectory(dir='/tmp') as folder:
        ca = Path(folder) / 'rds.pem'
        ca.write_text(request['ca_pem'])
        ca.chmod(0o600)
        with psycopg.connect(host=request['host'], port=5432, dbname='nigson', user=request['user'],
                             password=request['password'], sslmode='verify-full', sslrootcert=str(ca),
                             connect_timeout=10) as connection:
            _, correlation = grant(connection, request['issuer'], subject, roles)
    print('FIRST_ADMIN_GRANTED roles=' + ','.join(roles) + ' correlation=' + str(correlation), flush=True)


def failure_message(error):
    if isinstance(error, GrantFailure) and str(error) in SAFE_FAILURES:
        return 'FIRST_ADMIN_GRANT_FAILED category=' + str(error)
    if isinstance(error, psycopg.Error):
        # Never print libpq/server text: it can include connection details.
        state = getattr(error, 'sqlstate', None) or 'NONE'
        return 'FIRST_ADMIN_GRANT_FAILED category=DATABASE_ERROR sqlstate=' + state
    return 'FIRST_ADMIN_GRANT_FAILED category=UNCLASSIFIED'


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        raise SystemExit(failure_message(error)) from None
