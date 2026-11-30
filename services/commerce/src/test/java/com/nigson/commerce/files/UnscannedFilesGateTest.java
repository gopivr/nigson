package com.nigson.commerce.files;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

/** Promoting uploads without a scan result is a staging-only mode. */
class UnscannedFilesGateTest {
    @Test
    void onlyStageMayPromoteWithoutAScanner() {
        assertThatCode(() -> new FileService(null, null, null, null, null, null, "stage", null, true)).doesNotThrowAnyException();
        for (String env : new String[] {"local", "test", "dev", "qa", "prod"})
            assertThatThrownBy(() -> new FileService(null, null, null, null, null, null, env, null, true)).hasMessage("UNSCANNED_FILES_STAGE_ONLY");
    }
}
