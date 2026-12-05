-- Last PandaGo coverage result for an address, bound to the address version,
-- carrier mode and account it was checked against. Any address edit bumps the
-- version and so invalidates the result. Additive and nullable.
ALTER TABLE commerce.address
    ADD COLUMN coverage_status varchar(20),
    ADD COLUMN coverage_address_version bigint,
    ADD COLUMN coverage_mode varchar(10),
    ADD COLUMN coverage_account_hash char(64),
    ADD COLUMN coverage_checked_at timestamptz,
    ADD CONSTRAINT address_coverage_status_ck CHECK (coverage_status IS NULL OR coverage_status IN ('DELIVERABLE', 'NOT_SERVICEABLE', 'NOT_LOCATED')),
    ADD CONSTRAINT address_coverage_complete_ck CHECK ((coverage_status IS NULL) = (coverage_address_version IS NULL)
        AND (coverage_status IS NULL) = (coverage_mode IS NULL)
        AND (coverage_status IS NULL) = (coverage_account_hash IS NULL)
        AND (coverage_status IS NULL) = (coverage_checked_at IS NULL));
