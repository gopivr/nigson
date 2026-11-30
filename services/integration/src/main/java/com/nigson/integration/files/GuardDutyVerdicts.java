package com.nigson.integration.files;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Derives a scan verdict for one uploaded asset from GuardDuty Malware Protection for S3.
 * The owner's quarantine key is {env}/{owner}/{purpose}/{asset}/0/{ext}; uploads are
 * written once (If-None-Match), so exactly one version must exist and carry the
 * declared checksum. Missing tags mean the scan has not finished.
 */
public final class GuardDutyVerdicts {
    public static final String TAG = "GuardDutyMalwareScanStatus";
    public enum Result { PENDING, CLEAN, REJECTED }
    public record Verdict(Result result, String reasonCode) {
        public Verdict { Objects.requireNonNull(result); }
        static Verdict pending() { return new Verdict(Result.PENDING, null); }
        static Verdict clean() { return new Verdict(Result.CLEAN, null); }
        static Verdict rejected(String reason) { return new Verdict(Result.REJECTED, reason); }
    }

    /** Purposes each owner scans (matches the owners' FileValues key formats). */
    static final Map<String, List<String>> PURPOSES = Map.of(
            "commerce", List.of("image", "brochure"),
            "experience", List.of("image", "brochure", "distributor_proof"));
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
    private final boolean stageUnscanned;

    public GuardDutyVerdicts(String environment, ScanObjects objects, Clock clock, Duration scanDeadline) {
        this(environment, objects, clock, scanDeadline, false);
    }

    /**
     * stageUnscanned: staging only, where no malware scanner is available (the account's SCP
     * denies GuardDuty Malware Protection). The upload is still pinned and checksum-verified,
     * then reported CLEAN under scanner version "stage-unscanned" without a malware verdict.
     */
    public GuardDutyVerdicts(String environment, ScanObjects objects, Clock clock, Duration scanDeadline, boolean stageUnscanned) {
        if (!Set.of("local", "test", "dev", "qa", "stage", "prod").contains(environment) || objects == null || clock == null
                || scanDeadline == null || scanDeadline.isNegative() || scanDeadline.isZero())
            throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        this.environment = environment;
        this.objects = objects;
        this.clock = clock;
        this.scanDeadline = scanDeadline;
        if (stageUnscanned && !"stage".equals(environment)) throw new IllegalArgumentException("UNSCANNED_UPLOADS_STAGE_ONLY");
        this.stageUnscanned = stageUnscanned;
    }

    /** Reported to the owner so the audit shows whether a real scanner produced the verdict. */
    public String scannerVersion() { return stageUnscanned ? "stage-unscanned" : "aws-guardduty-malware-protection-s3"; }

    public Verdict verdict(String owner, UUID asset, String checksum) {
        var purposes = PURPOSES.get(owner);
        if (purposes == null || asset == null || checksum == null || !checksum.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("ASSET_SCAN_REQUEST_INVALID");
        var found = new ArrayList<ScanObjects.Version>();
        for (String purpose : purposes) {
            String prefix = environment + "/" + owner + "/" + purpose + "/" + asset + "/0/";
            for (var version : objects.versions(prefix))
                if (version.key().matches(java.util.regex.Pattern.quote(prefix) + "(?:jpg|png|webp|pdf)")) found.add(version);
        }
        // The owner emits the request only after verifying the upload, so absence is transient
        // (eventual listing) or a misconfiguration; retry rather than invent a verdict.
        if (found.isEmpty()) return Verdict.pending();
        if (found.size() > 1) return Verdict.rejected("AMBIGUOUS_OBJECT_VERSION");
        var version = found.getFirst();
        if (!objects.checksum(version.key(), version.versionId()).map(checksum::equals).orElse(false))
            return Verdict.rejected("CHECKSUM_MISMATCH");
        if (stageUnscanned) return Verdict.clean();
        var status = objects.scanStatus(version.key(), version.versionId());
        if (status.isEmpty()) {
            boolean overdue = version.lastModified() != null && version.lastModified().plus(scanDeadline).isBefore(clock.instant());
            return overdue ? Verdict.rejected("SCAN_TIMEOUT") : Verdict.pending();
        }
        return STATUSES.getOrDefault(status.get(), Verdict.rejected("SCAN_STATUS_UNRECOGNIZED"));
    }
}
