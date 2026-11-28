-- One customer may have only one current partner path. Historical rejected and closed applications remain visible.
ALTER TABLE experience.distributor_application DROP CONSTRAINT distributor_application_rule_1_ck;
ALTER TABLE experience.distributor_application ADD CONSTRAINT distributor_application_rule_1_ck CHECK (status IN ('SUBMITTED','UNDER_REVIEW','ACTIVATION_PENDING','APPROVED','REJECTED','CLOSED','SUSPENSION_PENDING','SUSPENDED'));
