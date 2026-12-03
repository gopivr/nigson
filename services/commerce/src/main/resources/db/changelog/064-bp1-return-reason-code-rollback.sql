DO $$ BEGIN IF EXISTS (SELECT 1 FROM commerce.return_request WHERE reason_code IS NOT NULL) THEN RAISE EXCEPTION 'Populated column commerce.return_request.reason_code: use expand/contract migration'; END IF; END $$;
ALTER TABLE commerce.return_request DROP CONSTRAINT return_request_reason_code_ck;
ALTER TABLE commerce.return_request DROP COLUMN reason_code;
