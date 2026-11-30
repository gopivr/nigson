package com.nigson.integration.files;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import com.nigson.integration.provider.JobExecution;
import com.nigson.integration.provider.JobHandler;
import com.nigson.integration.provider.JobValues;
import com.nigson.integration.provider.PrivateHttp;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.ProblemCode;
import com.nigson.shared.security.PrivateTarget;
import com.nigson.shared.security.PrivateWorkload;

/**
 * ASSET_SCAN job: reads the GuardDuty verdict for the pinned quarantine version and reports
 * it to Commerce API-132. The request body is deterministic per command, so every retry and
 * reconciliation resends the identical result; Commerce deduplicates and reconciles an
 * uncertain copy itself. Not-yet-scanned uploads stay UNKNOWN and are polled again.
 */
public final class AssetScanHandler implements JobHandler {
    public static final String SCANNER_VERSION = "aws-guardduty-malware-protection-s3";
    private static final PrivateWorkload.Route ROUTE = PrivateWorkload.ROUTES.stream()
            .filter(r -> r.api().equals("API-132") && r.client().equals("nigson-integration") && r.owner().equals("commerce"))
            .findFirst().orElseThrow();

    /** Business key: asset-scan:{owner}:{commandId}:{checksum}. */
    public record Request(String owner, UUID command, String checksum) {
        static Request parse(String key) {
            var parts = key == null ? new String[0] : key.split(":", -1);
            if (parts.length != 4 || !parts[0].equals("asset-scan") || !parts[3].matches("[a-f0-9]{64}"))
                throw new IllegalArgumentException("ASSET_SCAN_JOB_INVALID");
            return new Request(parts[1], UUID.fromString(parts[2]), parts[3]);
        }
        public String businessKey() { return "asset-scan:" + owner + ":" + command + ":" + checksum; }
    }

    private final URI base;
    private final GuardDutyVerdicts verdicts;
    private final Function<PrivateWorkload.Route, String> credentials;
    private final HttpClient http;

    public AssetScanHandler(String env, String commerceEndpoint, GuardDutyVerdicts verdicts, Function<PrivateWorkload.Route, String> credentials) {
        if (!Set.of("local", "test", "dev", "qa", "stage", "prod").contains(env) || commerceEndpoint == null || commerceEndpoint.length() > 2048)
            throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        URI uri = URI.create(commerceEndpoint);
        if (uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null || !Set.of("", "/").contains(uri.getPath()))
            throw new IllegalArgumentException("PRIVATE_TARGET_REQUIRED");
        if (Set.of("local", "test").contains(env)) {
            if (!"http".equals(uri.getScheme()) || !Set.of("commerce", "127.0.0.1", "localhost").contains(uri.getHost()))
                throw new IllegalArgumentException("LOCAL_PRIVATE_TARGET_REQUIRED");
        } else if (!PrivateTarget.transport(env, uri) || !uri.getHost().endsWith(".internal") || !PrivateTarget.port(env, uri))
            throw new IllegalArgumentException("APPROVED_PRIVATE_HTTPS_REQUIRED");
        this.base = uri;
        this.verdicts = Objects.requireNonNull(verdicts);
        this.credentials = Objects.requireNonNull(credentials);
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    public JobValues.Kind kind() { return JobValues.Kind.ASSET_SCAN; }
    public Provider provider() { return Provider.S3; }
    public Outcome execute(JobExecution.Claim claim) { return report(claim); }
    /** Both steps are read-only or idempotent, so recovery repeats the same lookup and report. */
    public Outcome reconcile(JobExecution.Claim claim) { return report(claim); }

    private Outcome report(JobExecution.Claim claim) {
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("PROVIDER_CALL_INSIDE_TRANSACTION");
        if (claim.job().kind() != kind()) return new Outcome(JobValues.State.FAILED, null, ProblemCode.PROVIDER_RULE_VIOLATION);
        Request request;
        try { request = Request.parse(claim.job().businessKey()); }
        catch (IllegalArgumentException invalid) { return new Outcome(JobValues.State.FAILED, null, ProblemCode.PROVIDER_RULE_VIOLATION); }
        // Only Commerce reports through this adapter; Experience files (API-136) are not enabled.
        if (!request.owner().equals("commerce") || !request.owner().equals(claim.job().owner()) || claim.job().resource() == null)
            return new Outcome(JobValues.State.FAILED, null, ProblemCode.PROVIDER_RULE_VIOLATION);
        GuardDutyVerdicts.Verdict verdict;
        try { verdict = verdicts.verdict(request.owner(), claim.job().resource(), request.checksum()); }
        catch (RuntimeException unavailable) { return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_UNAVAILABLE); }
        if (verdict.result() == GuardDutyVerdicts.Result.PENDING) return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_UNAVAILABLE);
        try {
            String token = credentials.apply(ROUTE);
            if (token == null || token.isBlank() || token.length() > 16384 || token.chars().anyMatch(c -> c < 32))
                return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_UNAVAILABLE);
            var body = EventCodec.JSON.createObjectNode()
                    .put("commandId", request.command().toString())
                    .put("checksumSha256", request.checksum())
                    .put("result", verdict.result().name())
                    .put("scannerVersion", verdicts.scannerVersion());
            if (verdict.reasonCode() != null) body.put("reasonCode", verdict.reasonCode());
            var target = base.resolve(ROUTE.path().replace("{id}", claim.job().resource().toString()));
            var http_request = HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(5))
                    .header("Authorization", "Bearer " + token)
                    .header("Content-Type", "application/json").header("Accept", "application/json")
                    .header("Idempotency-Key", request.command().toString())
                    .header("If-Match", "\"1\"")
                    .header("X-Correlation-ID", UUID.randomUUID().toString())
                    .POST(HttpRequest.BodyPublishers.ofByteArray(EventCodec.JSON.writeValueAsBytes(body))).build();
            var response = PrivateHttp.send(http, http_request, 65536, Duration.ofSeconds(6));
            int status = response.statusCode();
            if (status == 200) return new Outcome(JobValues.State.SUCCEEDED, null, null);
            if (status == 503 || status == 429 || status >= 500 || status == 401) return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_OUTCOME_UNKNOWN);
            if (status == 409 && problemCode(response.body()).equals("IDEMPOTENCY_IN_PROGRESS"))
                return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_OUTCOME_UNKNOWN);
            // A deterministic body that Commerce refuses will be refused again: stop for operators.
            return new Outcome(JobValues.State.FAILED, null, ProblemCode.PROVIDER_RULE_VIOLATION);
        } catch (RuntimeException uncertain) {
            return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_OUTCOME_UNKNOWN);
        }
    }

    private static String problemCode(byte[] body) {
        try {
            var node = EventCodec.JSON.readTree(body);
            return node.path("code").isString() ? node.path("code").asString() : "";
        } catch (RuntimeException unreadable) {
            return "";
        }
    }
}
