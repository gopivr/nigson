package com.nigson.integration.files;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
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
 * ASSET_SCAN job: gets the verdict for the pinned quarantine version (GuardDuty tag or the
 * ClamAV sidecar) and reports it to the owner: Commerce API-132 or, when an Experience
 * endpoint is configured, Experience API-136. The request body is deterministic per command, so
 * every retry and reconciliation resends the identical result; the owner deduplicates and
 * reconciles an uncertain copy itself. Not-yet-scanned uploads stay UNKNOWN and are polled again.
 */
public final class AssetScanHandler implements JobHandler {
    private static final Map<String, PrivateWorkload.Route> ROUTES = Map.of("commerce", route("API-132", "commerce"), "experience", route("API-136", "experience"));

    private static PrivateWorkload.Route route(String api, String owner) {
        return PrivateWorkload.ROUTES.stream()
                .filter(r -> r.api().equals(api) && r.client().equals("nigson-integration") && r.owner().equals(owner))
                .findFirst().orElseThrow();
    }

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

    private final Map<String, URI> bases;
    private final AssetVerdicts verdicts;
    private final Function<PrivateWorkload.Route, String> credentials;
    private final HttpClient http;

    public AssetScanHandler(String env, String commerceEndpoint, AssetVerdicts verdicts, Function<PrivateWorkload.Route, String> credentials) {
        this(env, commerceEndpoint, null, verdicts, credentials);
    }

    /** experienceEndpoint null: Experience requests are not reported and fail for operators. */
    public AssetScanHandler(String env, String commerceEndpoint, String experienceEndpoint, AssetVerdicts verdicts, Function<PrivateWorkload.Route, String> credentials) {
        if (!Set.of("local", "test", "dev", "qa", "stage", "prod").contains(env)) throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        var targets = new HashMap<String, URI>();
        targets.put("commerce", target(env, "commerce", commerceEndpoint));
        if (experienceEndpoint != null) targets.put("experience", target(env, "experience", experienceEndpoint));
        this.bases = Map.copyOf(targets);
        this.verdicts = Objects.requireNonNull(verdicts);
        this.credentials = Objects.requireNonNull(credentials);
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    private static URI target(String env, String owner, String endpoint) {
        if (endpoint == null || endpoint.length() > 2048) throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        URI uri = URI.create(endpoint);
        if (uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null || !Set.of("", "/").contains(uri.getPath()))
            throw new IllegalArgumentException("PRIVATE_TARGET_REQUIRED");
        if (Set.of("local", "test").contains(env)) {
            if (!"http".equals(uri.getScheme()) || !Set.of(owner, "127.0.0.1", "localhost").contains(uri.getHost()))
                throw new IllegalArgumentException("LOCAL_PRIVATE_TARGET_REQUIRED");
        } else if (!PrivateTarget.transport(env, uri) || !uri.getHost().endsWith(".internal") || !PrivateTarget.port(env, uri))
            throw new IllegalArgumentException("APPROVED_PRIVATE_HTTPS_REQUIRED");
        return uri;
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
        // Only owners with a configured endpoint are reported; anything else stops for operators.
        if (!bases.containsKey(request.owner()) || !request.owner().equals(claim.job().owner()) || claim.job().resource() == null)
            return new Outcome(JobValues.State.FAILED, null, ProblemCode.PROVIDER_RULE_VIOLATION);
        AssetVerdicts.Verdict verdict;
        try { verdict = verdicts.verdict(request.owner(), claim.job().resource(), request.checksum()); }
        catch (RuntimeException unavailable) { return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_UNAVAILABLE); }
        if (verdict.result() == AssetVerdicts.Result.PENDING) return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_UNAVAILABLE);
        try {
            var route = ROUTES.get(request.owner());
            String token = credentials.apply(route);
            if (token == null || token.isBlank() || token.length() > 16384 || token.chars().anyMatch(c -> c < 32))
                return new Outcome(JobValues.State.UNKNOWN, null, ProblemCode.PROVIDER_UNAVAILABLE);
            var body = EventCodec.JSON.createObjectNode()
                    .put("commandId", request.command().toString())
                    .put("checksumSha256", request.checksum())
                    .put("result", verdict.result().name())
                    .put("scannerVersion", verdicts.scannerVersion());
            if (verdict.reasonCode() != null) body.put("reasonCode", verdict.reasonCode());
            var target = bases.get(request.owner()).resolve(route.path().replace("{id}", claim.job().resource().toString()));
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
            // A deterministic body that the owner refuses will be refused again: stop for operators.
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
