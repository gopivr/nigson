-- Customer return requests carry a reason category beside the free-text details.
-- Additive and nullable: requests created before this change keep NULL.
ALTER TABLE commerce.return_request ADD COLUMN reason_code varchar(32);
ALTER TABLE commerce.return_request ADD CONSTRAINT return_request_reason_code_ck
    CHECK (reason_code IS NULL OR reason_code IN ('DEFECTIVE', 'DAMAGED_IN_TRANSIT', 'WRONG_ITEM', 'NOT_AS_DESCRIBED', 'CHANGED_MIND'));
