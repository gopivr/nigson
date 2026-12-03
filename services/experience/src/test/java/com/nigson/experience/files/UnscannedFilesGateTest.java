package com.nigson.experience.files;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

/** Promoting uploads without a scan result is a staging-only mode, exclusive with API-136 scanning. */
class UnscannedFilesGateTest {
    @Test
    void onlyStageWithoutAScannerMayPromoteUnscanned() {
        assertThatCode(() -> new ExperienceFileService(null, null, null, null, null, null, null, "stage", null, false, true)).doesNotThrowAnyException();
        for (String env : new String[] {"local", "test", "dev", "qa", "prod"})
            assertThatThrownBy(() -> new ExperienceFileService(null, null, null, null, null, null, null, env, null, false, true)).hasMessage("UNSCANNED_FILES_STAGE_ONLY");
        assertThatThrownBy(() -> new ExperienceFileService(null, null, null, null, null, null, null, "stage", null, true, true)).hasMessage("UNSCANNED_FILES_STAGE_ONLY");
    }
}
