DO $$ BEGIN IF EXISTS(SELECT 1 FROM integration.order_email) THEN RAISE EXCEPTION 'Populated order email intent: roll forward'; END IF; END $$;
DROP TABLE integration.order_email;
