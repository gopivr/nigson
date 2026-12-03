package com.nigson.integration.files;

import static org.assertj.core.api.Assertions.assertThat;

import com.nigson.integration.provider.JobExecution;
import com.nigson.integration.provider.JobRepository;
import com.nigson.integration.provider.JobValues;
import com.nigson.shared.events.EventCodec;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/** GuardDuty verdict mapping and the API-132 report, against an in-memory bucket and a stub Commerce. */
class GuardDutyScanTest {
    static final Instant NOW = Instant.parse("2026-11-30T12:00:00Z");
    static final UUID ASSET = UUID.fromString("0198c2a4-1b2c-7d3e-8f90-123456789abc");
    static final UUID COMMAND = UUID.fromString("0198c2a4-0000-7000-8000-000000000001");
    static final String SUM = "a".repeat(64);
    static final String KEY = "test/commerce/image/" + ASSET + "/0/jpg";

    /** In-memory quarantine bucket. */
    static final class Bucket implements ScanObjects {
        final List<Version> versions = new ArrayList<>();
        final Map<String, String> checksums = new HashMap<>(), tags = new HashMap<>();
        final Map<String, byte[]> bytes = new HashMap<>();
        final AtomicInteger opened = new AtomicInteger();
        public List<Version> versions(String prefix) { return versions.stream().filter(v -> v.key().startsWith(prefix)).toList(); }
        public Optional<String> checksum(String key, String version) { return Optional.ofNullable(checksums.get(key + "#" + version)); }
        public Optional<String> tag(String key, String version, String name) { return Optional.ofNullable(tags.get(key + "#" + version + "#" + name)); }
        public void putTag(String key, String version, String name, String value) { tags.put(key + "#" + version + "#" + name, value); }
        public java.io.InputStream open(String key, String version) { opened.incrementAndGet(); return new java.io.ByteArrayInputStream(bytes.getOrDefault(key + "#" + version, new byte[0])); }
        Bucket upload(String key, String version, String checksum, Instant at) { versions.add(new Version(key, version, at)); checksums.put(key + "#" + version, checksum); return this; }
        Bucket content(String key, String version, byte[] content) { bytes.put(key + "#" + version, content); return this; }
        Bucket guardDuty(String key, String version, String status) { putTag(key, version, GuardDutyVerdicts.TAG, status); return this; }
    }

    static GuardDutyVerdicts verdicts(Bucket bucket) { return new GuardDutyVerdicts("test", bucket, Clock.fixed(NOW, ZoneOffset.UTC), Duration.ofHours(6)); }

    @Test
    void mapsEveryGuardDutyStatusAndWaitsForUnscannedUploads() {
        var bucket = new Bucket().upload(KEY, "v1", SUM, NOW.minusSeconds(60));
        assertThat(verdicts(bucket).verdict("commerce", ASSET, SUM).result()).isEqualTo(GuardDutyVerdicts.Result.PENDING);
        for (var entry : Map.of("NO_THREATS_FOUND", "CLEAN:null", "THREATS_FOUND", "REJECTED:MALWARE_DETECTED", "UNSUPPORTED", "REJECTED:SCAN_UNSUPPORTED",
                "ACCESS_DENIED", "REJECTED:SCAN_ACCESS_DENIED", "FAILED", "REJECTED:SCAN_FAILED", "SOMETHING_NEW", "REJECTED:SCAN_STATUS_UNRECOGNIZED").entrySet()) {
            var v = verdicts(new Bucket().upload(KEY, "v1", SUM, NOW).guardDuty(KEY, "v1", entry.getKey())).verdict("commerce", ASSET, SUM);
            assertThat(v.result() + ":" + v.reasonCode()).as(entry.getKey()).isEqualTo(entry.getValue());
        }
    }

    @Test
    void failsClosedOnWrongBytesAmbiguityAndOverdueScans() {
        assertThat(verdicts(new Bucket().upload(KEY, "v1", "b".repeat(64), NOW).guardDuty(KEY, "v1", "NO_THREATS_FOUND")).verdict("commerce", ASSET, SUM).reasonCode()).isEqualTo("CHECKSUM_MISMATCH");
        assertThat(verdicts(new Bucket().upload(KEY, "v1", SUM, NOW).upload(KEY, "v2", SUM, NOW)).verdict("commerce", ASSET, SUM).reasonCode()).isEqualTo("AMBIGUOUS_OBJECT_VERSION");
        assertThat(verdicts(new Bucket().upload(KEY, "v1", SUM, NOW.minus(Duration.ofHours(7)))).verdict("commerce", ASSET, SUM).reasonCode()).isEqualTo("SCAN_TIMEOUT");
        // No upload visible yet, or another asset's object: wait, never invent a verdict.
        assertThat(verdicts(new Bucket()).verdict("commerce", ASSET, SUM).result()).isEqualTo(GuardDutyVerdicts.Result.PENDING);
        assertThat(verdicts(new Bucket().upload("test/commerce/image/" + ASSET + "/1/jpg", "v1", SUM, NOW)).verdict("commerce", ASSET, SUM).result()).isEqualTo(GuardDutyVerdicts.Result.PENDING);
    }

    HttpServer server;
    @AfterEach void stop() { if (server != null) server.stop(0); }

    record Call(String path, Map<String, String> headers, String body) {}

    AssetScanHandler handler(Bucket bucket, int[] statuses, String problem, List<Call> calls) throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var n = new AtomicInteger();
        server.createContext("/", exchange -> {
            var headers = new HashMap<String, String>();
            for (String h : List.of("Authorization", "If-Match", "Idempotency-Key", "Content-Type")) headers.put(h, exchange.getRequestHeaders().getFirst(h));
            calls.add(new Call(exchange.getRequestURI().getPath(), headers, new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
            int status = statuses[Math.min(n.getAndIncrement(), statuses.length - 1)];
            byte[] out = (status == 200 ? "{\"id\":\"" + ASSET + "\",\"state\":\"CLEAN\"}" : "{\"code\":\"" + problem + "\"}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, out.length);
            exchange.getResponseBody().write(out);
            exchange.close();
        });
        server.start();
        return new AssetScanHandler("test", "http://127.0.0.1:" + server.getAddress().getPort(), verdicts(bucket), route -> "synthetic-local-workload");
    }

    static JobExecution.Claim claim(boolean uncertain) {
        var job = new JobRepository.Record(UUID.randomUUID(), 1, JobValues.Kind.ASSET_SCAN, new AssetScanHandler.Request("commerce", COMMAND, SUM).businessKey(),
                "commerce", ASSET, JobValues.State.CLAIMED, 1, NOW, NOW.plusSeconds(30), null);
        return new JobExecution.Claim(job, 1, uncertain, null);
    }

    @Test
    void reportsCleanOnceWithTheCommandBoundRequest() throws Exception {
        var calls = new CopyOnWriteArrayList<Call>();
        var handler = handler(new Bucket().upload(KEY, "v1", SUM, NOW).guardDuty(KEY, "v1", "NO_THREATS_FOUND"), new int[] {200}, "", calls);
        assertThat(handler.execute(claim(false)).state()).isEqualTo(JobValues.State.SUCCEEDED);
        assertThat(calls).hasSize(1);
        var call = calls.getFirst();
        assertThat(call.path()).isEqualTo("/internal/v1/files/" + ASSET + "/scan-result");
        assertThat(call.headers()).containsEntry("If-Match", "\"1\"").containsEntry("Idempotency-Key", COMMAND.toString()).containsEntry("Authorization", "Bearer synthetic-local-workload");
        var body = EventCodec.JSON.readTree(call.body());
        assertThat(body.path("commandId").asString()).isEqualTo(COMMAND.toString());
        assertThat(body.path("checksumSha256").asString()).isEqualTo(SUM);
        assertThat(body.path("result").asString()).isEqualTo("CLEAN");
        assertThat(body.path("scannerVersion").asString()).isEqualTo(GuardDutyVerdicts.SCANNER_VERSION);
        assertThat(body.has("reasonCode")).isFalse();
    }

    @Test
    void waitsWithoutCallingCommerceUntilScanned() throws Exception {
        var calls = new CopyOnWriteArrayList<Call>();
        var handler = handler(new Bucket().upload(KEY, "v1", SUM, NOW), new int[] {200}, "", calls);
        assertThat(handler.execute(claim(false)).state()).isEqualTo(JobValues.State.UNKNOWN);
        assertThat(calls).isEmpty();
    }

    @Test
    void uncertainCommerceOutcomesResendTheIdenticalBody() throws Exception {
        var calls = new CopyOnWriteArrayList<Call>();
        var handler = handler(new Bucket().upload(KEY, "v1", SUM, NOW).guardDuty(KEY, "v1", "THREATS_FOUND"), new int[] {503, 409, 200}, "IDEMPOTENCY_IN_PROGRESS", calls);
        assertThat(handler.execute(claim(false)).state()).isEqualTo(JobValues.State.UNKNOWN);
        assertThat(handler.reconcile(claim(true)).state()).isEqualTo(JobValues.State.UNKNOWN);
        assertThat(handler.reconcile(claim(true)).state()).isEqualTo(JobValues.State.SUCCEEDED);
        assertThat(calls).hasSize(3);
        assertThat(calls.stream().map(Call::body).distinct()).hasSize(1);
        assertThat(EventCodec.JSON.readTree(calls.getFirst().body()).path("reasonCode").asString()).isEqualTo("MALWARE_DETECTED");
    }

    @Test
    void refusedResultsStopForOperatorsAndForeignOwnersAreNotReported() throws Exception {
        var calls = new CopyOnWriteArrayList<Call>();
        var handler = handler(new Bucket().upload(KEY, "v1", SUM, NOW).guardDuty(KEY, "v1", "NO_THREATS_FOUND"), new int[] {409}, "IDEMPOTENCY_HASH_MISMATCH", calls);
        assertThat(handler.execute(claim(false)).state()).isEqualTo(JobValues.State.FAILED);
        var experience = new JobRepository.Record(UUID.randomUUID(), 1, JobValues.Kind.ASSET_SCAN, new AssetScanHandler.Request("experience", COMMAND, SUM).businessKey(),
                "experience", ASSET, JobValues.State.CLAIMED, 1, NOW, NOW, null);
        assertThat(handler.execute(new JobExecution.Claim(experience, 1, false, null)).state()).isEqualTo(JobValues.State.FAILED);
        assertThat(calls).hasSize(1);
    }

    @Test
    void experienceUploadsAreReportedToApi136WhenItsEndpointIsConfigured() throws Exception {
        var calls = new CopyOnWriteArrayList<Call>();
        String proof = "test/experience/distributor_proof/" + ASSET + "/0/pdf";
        handler(new Bucket(), new int[] {200}, "", calls);
        String url = "http://127.0.0.1:" + server.getAddress().getPort();
        var handler = new AssetScanHandler("test", url, url, verdicts(new Bucket().upload(proof, "v1", SUM, NOW).guardDuty(proof, "v1", "NO_THREATS_FOUND")),
                route -> route.api().equals("API-136") && route.owner().equals("experience") ? "experience-scan-token" : "wrong-audience");
        var job = new JobRepository.Record(UUID.randomUUID(), 1, JobValues.Kind.ASSET_SCAN, new AssetScanHandler.Request("experience", COMMAND, SUM).businessKey(),
                "experience", ASSET, JobValues.State.CLAIMED, 1, NOW, NOW.plusSeconds(30), null);
        assertThat(handler.execute(new JobExecution.Claim(job, 1, false, null)).state()).isEqualTo(JobValues.State.SUCCEEDED);
        assertThat(calls).hasSize(1);
        assertThat(calls.getFirst().path()).isEqualTo("/internal/v1/files/" + ASSET + "/scan-result");
        assertThat(calls.getFirst().headers()).containsEntry("Authorization", "Bearer experience-scan-token").containsEntry("Idempotency-Key", COMMAND.toString()).containsEntry("If-Match", "\"1\"");
        assertThat(calls.getFirst().body()).contains("\"result\":\"CLEAN\"");
        // Local targets must name the owner's host or loopback.
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new AssetScanHandler("test", url, "http://commerce:8082", verdicts(new Bucket()), route -> "t"))
                .hasMessage("LOCAL_PRIVATE_TARGET_REQUIRED");
    }
}
