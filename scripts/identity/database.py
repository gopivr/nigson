"""Initialize only the dedicated identity database using supplied owner credentials."""
from contextlib import contextmanager
import os
import re

import psycopg
from psycopg import sql


@contextmanager
def temporary_owner_membership(connection, role):
    """Borrow owner privileges for a provisioner, preserving its prior grant."""
    user = connection.execute('SELECT current_user').fetchone()[0]
    ready = connection.execute("SELECT pg_has_role(current_user,%s,'SET'), pg_has_role(current_user,%s,'USAGE')", (role,role)).fetchone()
    if all(ready):
        yield
        return
    previous = connection.execute(
        'SELECT admin_option,inherit_option,set_option FROM pg_auth_members '
        'WHERE roleid=%s::regrole AND member=current_user::regrole AND grantor=current_user::regrole', (role,)).fetchone()
    connection.execute(sql.SQL('GRANT {} TO {} WITH INHERIT TRUE, SET TRUE').format(sql.Identifier(role),sql.Identifier(user)))
    try:
        yield
    finally:
        # An aborted transaction will roll back the temporary grant itself.
        if connection.info.transaction_status != psycopg.pq.TransactionStatus.INERROR:
            if previous is None:
                connection.execute(sql.SQL('REVOKE {} FROM {} GRANTED BY {}').format(sql.Identifier(role),sql.Identifier(user),sql.Identifier(user)))
            else:
                connection.execute(sql.SQL('GRANT {} TO {} WITH ADMIN {}, INHERIT {}, SET {}').format(
                    sql.Identifier(role),sql.Identifier(user),*[sql.SQL('TRUE' if flag else 'FALSE') for flag in previous]))


def bootstrap(admin_dsn: str, password: str, environment: str):
    if environment not in {"test", "dev", "qa", "stage", "prod"} or not password or environment != "test" and password.startswith(("mock-", "test-")):
        raise ValueError("IDENTITY_DATABASE_INPUT_REQUIRED")
    info = psycopg.conninfo.conninfo_to_dict(admin_dsn)
    if info.get("sslmode") != "verify-full" or not info.get("sslrootcert") or not info.get("host"):
        raise ValueError("VERIFIED_IDENTITY_DATABASE_TLS_REQUIRED")
    if info.get("dbname", "postgres") != "postgres":
        raise ValueError("DEDICATED_IDENTITY_BOOTSTRAP_REQUIRED")
    with psycopg.connect(admin_dsn, autocommit=True, connect_timeout=5) as conn:
        # Never rotate an existing role implicitly. Credential rotation is an explicit paired rollout.
        if not conn.execute("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nigson_identity')").fetchone()[0]:
            conn.execute(sql.SQL("CREATE ROLE nigson_identity LOGIN PASSWORD {} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS").format(sql.Literal(password)))
        flags = conn.execute("SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls FROM pg_roles WHERE rolname='nigson_identity'").fetchone()
        if any(flags):
            raise ValueError("IDENTITY_ROLE_PRIVILEGE_DRIFT")
        with temporary_owner_membership(conn, 'nigson_identity'):
            if not conn.execute("SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname='keycloak')").fetchone()[0]:
                conn.execute("CREATE DATABASE keycloak OWNER nigson_identity ENCODING 'UTF8'")
            owner = conn.execute("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='keycloak'").fetchone()[0]
            if owner != "nigson_identity":
                # Adopt only RDS's empty initial database owned by its provisioning user.
                if owner != info.get("user"):
                    raise ValueError("IDENTITY_DATABASE_OWNER_DRIFT")
                with psycopg.connect(**{**info, "dbname":"keycloak"}, autocommit=True, connect_timeout=5) as initial:
                    if initial.execute("SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema'))").fetchone()[0]:
                        raise ValueError("IDENTITY_DATABASE_OWNER_DRIFT")
                conn.execute("ALTER DATABASE keycloak OWNER TO nigson_identity")
            conn.execute("REVOKE CONNECT,TEMPORARY ON DATABASE keycloak FROM PUBLIC")
            conn.execute("GRANT CONNECT,TEMPORARY ON DATABASE keycloak TO nigson_identity")
    private = {**info, "dbname": "keycloak", "user": "nigson_identity", "password": password}
    with psycopg.connect(**private, connect_timeout=5) as conn:
        conn.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
        conn.execute("ALTER SCHEMA public OWNER TO nigson_identity")


if __name__ == "__main__":
    try:
        bootstrap(os.environ["IDENTITY_ADMIN_DSN"], os.environ["IDENTITY_OWNER_PASSWORD"], os.environ["APP_ENV"])
        print("IDENTITY_DATABASE_BOOTSTRAP_COMPLETE")
    except Exception:
        raise SystemExit("IDENTITY_DATABASE_BOOTSTRAP_REJECTED") from None
