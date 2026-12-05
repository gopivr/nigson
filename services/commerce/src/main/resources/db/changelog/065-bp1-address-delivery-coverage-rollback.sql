ALTER TABLE commerce.address
    DROP CONSTRAINT address_coverage_complete_ck,
    DROP CONSTRAINT address_coverage_status_ck,
    DROP COLUMN coverage_checked_at,
    DROP COLUMN coverage_account_hash,
    DROP COLUMN coverage_mode,
    DROP COLUMN coverage_address_version,
    DROP COLUMN coverage_status;
