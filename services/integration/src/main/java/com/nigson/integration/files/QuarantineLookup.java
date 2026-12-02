package com.nigson.integration.files;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Finds the one quarantine version an owner's scan request refers to. The owner's key is
 * {env}/{owner}/{purpose}/{asset}/0/{ext}; uploads are written once (If-None-Match), so
 * exactly one version must exist and carry the declared checksum.
 */
final class QuarantineLookup {
    private QuarantineLookup() {}

    /** Purposes each owner scans (matches the owners' FileValues key formats). */
    static final Map<String, List<String>> PURPOSES = Map.of(
            "commerce", List.of("image", "brochure"),
            "experience", List.of("image", "brochure", "distributor_proof"));

    /** Either the verified version, or the verdict to return without scanning. */
    record Found(ScanObjects.Version version, AssetVerdicts.Verdict decided) {}

    static Found find(String environment, ScanObjects objects, String owner, UUID asset, String checksum) {
        var purposes = PURPOSES.get(owner);
        if (purposes == null || asset == null || checksum == null || !checksum.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("ASSET_SCAN_REQUEST_INVALID");
        var found = new ArrayList<ScanObjects.Version>();
        for (String purpose : purposes) {
            String prefix = environment + "/" + owner + "/" + purpose + "/" + asset + "/0/";
            for (var version : objects.versions(prefix))
                if (version.key().matches(Pattern.quote(prefix) + "(?:jpg|png|webp|pdf)")) found.add(version);
        }
        // The owner emits the request only after verifying the upload, so absence is transient
        // (eventual listing) or a misconfiguration; retry rather than invent a verdict.
        if (found.isEmpty()) return new Found(null, AssetVerdicts.Verdict.pending());
        if (found.size() > 1) return new Found(null, AssetVerdicts.Verdict.rejected("AMBIGUOUS_OBJECT_VERSION"));
        var version = found.getFirst();
        if (!objects.checksum(version.key(), version.versionId()).map(checksum::equals).orElse(false))
            return new Found(null, AssetVerdicts.Verdict.rejected("CHECKSUM_MISMATCH"));
        return new Found(version, null);
    }
}
