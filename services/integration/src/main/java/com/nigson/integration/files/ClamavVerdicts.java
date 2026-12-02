package com.nigson.integration.files;

import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Scans one quarantined upload with the ClamAV sidecar. The verdict is written to the
 * version as a tag before it is returned, so a retried or reconciled job re-reports the
 * same result even after the signatures change. The scanned bytes must hash to the
 * declared checksum. If clamd stays unavailable past the deadline the upload is rejected.
 */
public final class ClamavVerdicts implements AssetVerdicts {
    public static final String TAG = "NigsonClamavScanStatus";
    public static final String SCANNER_VERSION = "clamav-clamd-instream";
    /** Largest upload any owner accepts (10 MiB brochures). */
    static final long MAX_BYTES = 10L * 1024 * 1024;
    private static final Map<String, Verdict> STATUSES = Map.of(
            "NO_THREATS_FOUND", Verdict.clean(),
            "THREATS_FOUND", Verdict.rejected("MALWARE_DETECTED"),
            "UNSUPPORTED", Verdict.rejected("SCAN_UNSUPPORTED"),
            "CHECKSUM_MISMATCH", Verdict.rejected("CHECKSUM_MISMATCH"),
            "SCAN_TIMEOUT", Verdict.rejected("SCAN_TIMEOUT"));

    private final String environment;
    private final ScanObjects objects;
    private final Clamd clamd;
    private final Clock clock;
    private final Duration scanDeadline;

    public ClamavVerdicts(String environment, ScanObjects objects, Clamd clamd, Clock clock, Duration scanDeadline) {
        if (!Set.of("local", "test", "dev", "qa", "stage", "prod").contains(environment) || objects == null || clamd == null || clock == null
                || scanDeadline == null || scanDeadline.isNegative() || scanDeadline.isZero())
            throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        this.environment = environment;
        this.objects = objects;
        this.clamd = clamd;
        this.clock = clock;
        this.scanDeadline = scanDeadline;
    }

    public String scannerVersion() { return SCANNER_VERSION; }

    public Verdict verdict(String owner, UUID asset, String checksum) {
        var found = QuarantineLookup.find(environment, objects, owner, asset, checksum);
        if (found.decided() != null) return found.decided();
        var version = found.version();
        var recorded = objects.tag(version.key(), version.versionId(), TAG);
        if (recorded.isPresent()) return STATUSES.getOrDefault(recorded.get(), Verdict.rejected("SCAN_STATUS_UNRECOGNIZED"));
        String status;
        try (var bytes = objects.open(version.key(), version.versionId())) {
            var scan = clamd.scan(bytes, MAX_BYTES);
            status = scan.sha256() == null || scan.sha256().equals(checksum) ? scan.status() : "CHECKSUM_MISMATCH";
        } catch (RuntimeException | java.io.IOException unavailable) {
            boolean overdue = version.lastModified() != null && version.lastModified().plus(scanDeadline).isBefore(clock.instant());
            if (!overdue) return Verdict.pending();
            status = "SCAN_TIMEOUT";
        }
        // Record first: a verdict is reported only once it is durable on the version.
        objects.putTag(version.key(), version.versionId(), TAG, status);
        return STATUSES.get(status);
    }
}
