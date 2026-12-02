package com.nigson.integration.files;

import java.util.Objects;
import java.util.UUID;

/** A malware verdict source for one quarantined upload (GuardDuty tags or the ClamAV sidecar). */
public interface AssetVerdicts {
    enum Result { PENDING, CLEAN, REJECTED }

    record Verdict(Result result, String reasonCode) {
        public Verdict { Objects.requireNonNull(result); }
        static Verdict pending() { return new Verdict(Result.PENDING, null); }
        static Verdict clean() { return new Verdict(Result.CLEAN, null); }
        static Verdict rejected(String reason) { return new Verdict(Result.REJECTED, reason); }
    }

    /** PENDING means "not decided yet, ask again"; CLEAN/REJECTED are final for this version. */
    Verdict verdict(String owner, UUID asset, String checksum);

    /** Reported to the owner as scannerVersion; constant so a resent report is byte-identical. */
    String scannerVersion();
}
