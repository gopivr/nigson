-- ADR-037 guest checkout. Short-lived admission budget for anonymous guest
-- sessions, keyed by the keyed socket-IP fingerprint already used for pending
-- logins. Rows older than one hour are pruned on every admission.
CREATE TABLE commerce.guest_admission (
    id uuid NOT NULL,
    remote_hash char(64) NOT NULL,
    admitted_at timestamptz NOT NULL,
    CONSTRAINT guest_admission_id_pk PRIMARY KEY (id),
    CONSTRAINT guest_admission_remote_hash_ck CHECK (remote_hash ~ '^[a-f0-9]{64}$')
);
CREATE INDEX guest_admission_remote_hash_ix ON commerce.guest_admission (remote_hash, admitted_at);
CREATE INDEX guest_admission_admitted_at_ix ON commerce.guest_admission (admitted_at);
GRANT SELECT, INSERT, DELETE ON commerce.guest_admission TO nigson_commerce_app;
