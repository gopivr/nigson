package com.nigson.integration.files;

import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import com.nigson.integration.platform.AuditWriter;
import com.nigson.integration.platform.EventHandler;
import com.nigson.integration.provider.JobRepository;
import com.nigson.integration.provider.JobValues;
import com.nigson.shared.problem.ApiValues;
import com.nigson.shared.problem.AuditValues;
import com.nigson.shared.problem.Problem;
import com.nigson.shared.problem.ProblemCode;

/** EVT-025: persists one ASSET_SCAN job per scan command in the inbox transaction; no S3 or HTTP here. */
public final class FileScanRequestedHandler implements EventHandler {
    private final JobRepository jobs;
    private final AuditWriter audit;

    public FileScanRequestedHandler(JobRepository jobs, AuditWriter audit) {
        this.jobs = jobs;
        this.audit = audit;
    }

    public String eventType() { return "file.scan.requested.v1"; }

    public String handle(JdbcTemplate jdbc, JsonNode event) {
        if (!event.path("event_type").asString().equals(eventType())) throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
        jdbc.execute("SET LOCAL lock_timeout='500ms'");
        jdbc.execute("SET LOCAL statement_timeout='2s'");
        var payload = event.path("payload");
        String owner = event.path("producer").asString();
        if (!Set.of("commerce", "experience").contains(owner) || !payload.isObject() || payload.size() != 3
                || !Set.of("owner_service", "asset_id", "checksum_sha256").containsAll(payload.propertyNames())
                || !owner.equals(payload.path("owner_service").asString()))
            throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
        UUID asset = ApiValues.uuid(payload.path("asset_id").asString());
        UUID command = ApiValues.uuid(event.path("event_id").asString());
        String checksum = payload.path("checksum_sha256").asString();
        if (!asset.toString().equals(event.path("aggregate_id").asString()) || checksum == null || !checksum.matches("[a-f0-9]{64}"))
            throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
        var key = new AssetScanHandler.Request(owner, command, checksum).businessKey();
        var saved = jobs.enqueueTracked(JobValues.Kind.ASSET_SCAN, key, owner, asset);
        if (saved.created())
            audit.append("integration-event-worker", AuditValues.ActorKind.SYSTEM, AuditValues.Action.QUEUE_REPLAY, AuditValues.Resource.QUEUE,
                    saved.job().id(), ApiValues.uuid(event.path("correlation_id").asString()), AuditValues.Reason.RECONCILIATION, null,
                    Map.of("state", "PENDING", "version", saved.job().version()), null);
        return "APPLIED";
    }
}
