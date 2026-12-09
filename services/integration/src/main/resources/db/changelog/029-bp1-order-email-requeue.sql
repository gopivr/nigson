-- ADR-038 fix: Commerce order numbers (NIG_<hex>) and blank names were rejected as CONTEXT_INVALID
-- before any provider call. Those rows were never submitted, so re-queueing cannot duplicate a send.
-- Limited to the last 14 days so customers are not emailed about old orders.
UPDATE integration.order_email
   SET stage = 'PENDING', error_code = NULL, attempt_count = 0, lease_until = NULL, next_attempt_at = now(),
       version = version + 1, updated_at = now(), updated_by = 'migration-029'
 WHERE stage = 'FAILED' AND error_code = 'CONTEXT_INVALID' AND submitted_at IS NULL
   AND created_at > now() - interval '14 days';
