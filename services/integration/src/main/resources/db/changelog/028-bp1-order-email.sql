-- ADR-038: owned transactional order email intent. No recipient address, name or rendered body is stored;
-- the worker reads current Commerce API-122 context for each attempt.
CREATE TABLE integration.order_email (
    id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by varchar(200) NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by varchar(200) NOT NULL,
    version bigint NOT NULL DEFAULT 0,
    kind varchar(20) NOT NULL,
    business_key varchar(120) NOT NULL,
    order_id uuid NOT NULL,
    shipment_id uuid,
    source_event_id uuid NOT NULL,
    correlation_id uuid NOT NULL,
    stage varchar(20) NOT NULL DEFAULT 'PENDING',
    attempt_count integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    lease_until timestamptz,
    template_revision varchar(20),
    sender varchar(254),
    submitted_at timestamptz,
    provider_message_id varchar(160),
    error_code varchar(60),
    reported_stage varchar(20),
    report_attempts integer NOT NULL DEFAULT 0,
    next_report_at timestamptz,
    CONSTRAINT order_email_id_pk PRIMARY KEY (id),
    CONSTRAINT order_email_business_key_uq UNIQUE (business_key),
    CONSTRAINT order_email_version_ck CHECK (version >= 0),
    CONSTRAINT order_email_id_nonnil_ck CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CONSTRAINT order_email_order_nonnil_ck CHECK (order_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CONSTRAINT order_email_kind_ck CHECK (kind IN ('ORDER_RECEIVED','ORDER_PAID','ORDER_SHIPPED')),
    CONSTRAINT order_email_shipment_ck CHECK ((kind = 'ORDER_SHIPPED') = (shipment_id IS NOT NULL)),
    CONSTRAINT order_email_key_ck CHECK (business_key ~ '^order-email:(ORDER_RECEIVED|ORDER_PAID|ORDER_SHIPPED):[0-9a-f-]{36}$'),
    CONSTRAINT order_email_stage_ck CHECK (stage IN ('PENDING','SUBMITTING','SENT','UNKNOWN','SUPPRESSED','FAILED')),
    CONSTRAINT order_email_reported_ck CHECK (reported_stage IS NULL OR reported_stage IN ('SENT','UNKNOWN','SUPPRESSED','FAILED')),
    CONSTRAINT order_email_attempts_ck CHECK (attempt_count >= 0 AND report_attempts >= 0),
    CONSTRAINT order_email_submitted_ck CHECK (stage NOT IN ('SUBMITTING','SENT','UNKNOWN') OR submitted_at IS NOT NULL),
    CONSTRAINT order_email_sent_ck CHECK (stage <> 'SENT' OR provider_message_id IS NOT NULL)
);

GRANT SELECT, INSERT, UPDATE ON integration.order_email TO nigson_integration_app;

CREATE INDEX order_email_stage_next_attempt_at_ix ON integration.order_email (stage,next_attempt_at);

CREATE INDEX order_email_unreported_ix ON integration.order_email (next_report_at) WHERE stage IN ('SENT','UNKNOWN','SUPPRESSED','FAILED') AND reported_stage IS DISTINCT FROM stage;
