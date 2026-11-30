package com.nigson.integration.files;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** Read-only view of quarantine object versions and their GuardDuty verdict tags. */
public interface ScanObjects {
    record Version(String key, String versionId, Instant lastModified) {}

    /** Object versions (not delete markers) whose key starts with the prefix; at most a few. */
    List<Version> versions(String prefix);

    /** Stored SHA-256 checksum (lowercase hex) of that exact version, or empty if absent. */
    Optional<String> checksum(String key, String versionId);

    /** Value of the GuardDutyMalwareScanStatus tag on that exact version, or empty if not scanned yet. */
    Optional<String> scanStatus(String key, String versionId);
}
