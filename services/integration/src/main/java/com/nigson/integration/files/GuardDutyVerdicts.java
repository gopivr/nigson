package com.nigson.integration.files;

import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Derives a scan verdict for one uploaded asset from GuardDuty Malware Protection for S3,
 * which tags each scanned quarantine version. Missing tags mean the scan has not finished.
 */
public final class GuardDutyVerdicts implements AssetVerdicts {
    public static final String TAG = "GuardDutyMalwareScanStatus";
    public static final String SCANNER_VERSION = "aws-guardduty-malware-protection-s3";
    private static final Map<String, Verdict> STATUSES = Map.of(
            "NO_THREATS_FOUND", Verdict.clean(),
            "THREATS_FOUND", Verdict.rejected("MALWARE_DETECTED"),
            "UNSUPPORTED", Verdict.rejected("SCAN_UNSUPPORTED"),
            "ACCESS_DENIED", Verdict.rejected("SCAN_ACCESS_DENIED"),
            "FAILED", Verdict.rejected("SCAN_FAILED"));

    private final String environment;
    private final ScanObjects objects;
    private final Clock clock;
    private final Duration scanDeadline;

    public GuardDutyVerdicts(String environment, ScanObjects objects, Clock clock, Duration scanDeadline) {
        if (!Set.of("local", "test", "dev", "qa", "stage", "prod").contains(environment) || objects == null || clock == null
                || scanDeadline == null || scanDeadline.isNegative() || scanDeadline.isZero())
            throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        this.environment = environment;
        this.objects = objects;
        this.clock = clock;
        this.scanDeadline = scanDeadline;
    }

    public String scannerVersion() { return SCANNER_VERSION; }

    public Verdict verdict(String owner, UUID asset, String checksum) {
        var found = QuarantineLookup.find(environment, objects, owner, asset, checksum);
        if (found.decided() != null) return found.decided();
        var version = found.version();
        var status = objects.tag(version.key(), version.versionId(), TAG);
        if (status.isEmpty()) {
            boolean overdue = version.lastModified() != null && version.lastModified().plus(scanDeadline).isBefore(clock.instant());
            return overdue ? Verdict.rejected("SCAN_TIMEOUT") : Verdict.pending();
        }
        return STATUSES.getOrDefault(status.get(), Verdict.rejected("SCAN_STATUS_UNRECOGNIZED"));
    }
}
