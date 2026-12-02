package com.nigson.integration.files;

import java.io.InputStream;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** Quarantine object versions, their stored checksum, verdict tags and (for ClamAV) their bytes. */
public interface ScanObjects {
    record Version(String key, String versionId, Instant lastModified) {}

    /** Object versions (not delete markers) whose key starts with the prefix; at most a few. */
    List<Version> versions(String prefix);

    /** Stored SHA-256 checksum (lowercase hex) of that exact version, or empty if absent. */
    Optional<String> checksum(String key, String versionId);

    /** Value of the named tag on that exact version, or empty if it is not set. */
    Optional<String> tag(String key, String versionId, String name);

    /** Sets the named tag on that exact version, keeping its other tags. */
    void putTag(String key, String versionId, String name, String value);

    /** The bytes of that exact version; the caller closes the stream. */
    InputStream open(String key, String versionId);
}
