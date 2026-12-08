package com.nigson.experience.files;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nigson.shared.problem.Problem;
import com.nigson.shared.problem.ProblemCode;
import com.nigson.shared.security.ActorAssertion;
import com.nigson.shared.security.PrivateWorkload;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

/** CMS images are delivered by the CDN: API-116 returns their permanent public URL, never a signed private link. */
class PublicMediaDownloadTest {
    static final UUID EDITOR = UUID.randomUUID();
    static final String KEY = "stage/experience/image/0b0f7a52-9a51-4c43-8f39-3f1f6a5f2c11/1/webp";

    @Test
    void cleanPublicImageReturnsPermanentCdnUrl() {
        var files = new Files(image("CLEAN"));
        var download = service(files, "https://stage.nigson.com/media/").download(proof("API-116"), files.row.id(), UUID.randomUUID());
        assertThat(download.url()).isEqualTo("https://stage.nigson.com/media/" + KEY);
        assertThat(download.expiresAt()).isNull();
    }

    @Test
    void rejectedImageIsReportedDistinctlyFromPendingScan() {
        var rejected = new Files(image("REJECTED"));
        assertThatThrownBy(() -> service(rejected, "https://stage.nigson.com/media/").download(proof("API-116"), rejected.row.id(), UUID.randomUUID()))
                .isInstanceOfSatisfying(Problem.Failure.class, f -> assertThat(f.code).isEqualTo(ProblemCode.FILES_RULE_VIOLATION));
        var pending = new Files(image("QUARANTINED"));
        assertThatThrownBy(() -> service(pending, "https://stage.nigson.com/media/").download(proof("API-116"), pending.row.id(), UUID.randomUUID()))
                .isInstanceOfSatisfying(Problem.Failure.class, f -> assertThat(f.code).isEqualTo(ProblemCode.INVALID_TRANSITION));
    }

    @Test
    void missingCdnBaseFailsClosed() {
        var files = new Files(image("CLEAN"));
        assertThatThrownBy(() -> service(files, null).download(proof("API-116"), files.row.id(), UUID.randomUUID()))
                .isInstanceOfSatisfying(Problem.Failure.class, f -> assertThat(f.code).isEqualTo(ProblemCode.PROVIDER_UNAVAILABLE));
    }

    @Test
    void baseUrlIsValidatedAndRequiredWhereFilesAreDeployed() {
        assertThat(FileConfiguration.publicBase(env("prod", "true", "https://nigson.com/media/"))).isEqualTo("https://nigson.com/media/");
        assertThat(FileConfiguration.publicBase(env("local", "true", ""))).isNull();
        assertThatThrownBy(() -> FileConfiguration.publicBase(env("stage", "true", ""))).hasMessage("PUBLIC_ASSET_TARGET_REQUIRED");
        for (String bad : new String[] {"http://nigson.com/media/", "https://nigson.com/media", "https://user@nigson.com/media/", "https://nigson.com/media/?x=1", "https://cdn.invalid/media/", "https://nigson.com/a/../media/"})
            assertThatThrownBy(() -> FileConfiguration.publicBase(env("prod", "true", bad))).hasMessage("PUBLIC_ASSET_TARGET_INVALID");
    }

    static MockEnvironment env(String app, String enabled, String base) {
        return new MockEnvironment().withProperty("APP_ENV", app).withProperty("NIGSON_FILES_ENABLED", enabled).withProperty("NIGSON_PUBLIC_ASSET_BASE_URL", base);
    }

    static ExperienceFileService service(FileRepository files, String base) {
        return new ExperienceFileService(files, new Storage(), null, null, null, null, null, "stage", null, false, false, base);
    }

    static PrivateWorkload.Proof proof(String api) {
        var actor = new ActorAssertion.Actor(EDITOR, "https://id.synthetic.test/realms/nigson", "synthetic-editor", null, Set.of("CONTENT_EDITOR"), Set.of("files.download_WITH_SIGNED_ACTOR"), null);
        return new PrivateWorkload.Proof("nigson-commerce", "synthetic", new PrivateWorkload.Route(api, "GET", "/api/v1/experience/files/{assetId}/download", "experience", "nigson-commerce", "files.download_WITH_SIGNED_ACTOR", 3), actor);
    }

    static FileRepository.Stored image(String status) {
        return new FileRepository.Stored(UUID.randomUUID(), EDITOR, null, KEY, "IMAGE", "image/webp", 2048, "c".repeat(64), "PUBLIC", status, null, null, 2,
                KEY.replace("/1/", "/0/"), KEY, Instant.now(), UUID.randomUUID(), null, null, null, null, null, null, null);
    }

    record Files(FileRepository.Stored row) implements FileRepository {
        public Stored find(UUID asset, boolean lock) { return row; }
        public Stored create(UUID a, UUID o, UUID g, FileValues.Upload i, String s, String t, Instant e, String x) { throw new UnsupportedOperationException(); }
        public Stored quarantined(Stored b, FileStorage.ObjectInfo i, UUID c, String a) { throw new UnsupportedOperationException(); }
        public Stored claim(Stored b, FileValues.Scan s, String h, Instant l, String a) { throw new UnsupportedOperationException(); }
        public Stored unknown(Stored b, String h, String a) { throw new UnsupportedOperationException(); }
        public Stored finish(Stored b, String r, String h, String v, String a) { throw new UnsupportedOperationException(); }
    }

    static final class Storage implements FileStorage {
        public boolean configured() { return true; }
        public Signed upload(UUID a, String k, FileValues.Upload i, String o, Instant t) { throw new UnsupportedOperationException(); }
        public ObjectInfo quarantine(String k) { throw new UnsupportedOperationException(); }
        public ObjectInfo finalObject(String k, boolean p) { throw new UnsupportedOperationException(); }
        public void promote(String s, String v, String e, String f, boolean p) { throw new UnsupportedOperationException(); }
        public Signed download(String k, boolean p, Instant t) { throw new AssertionError("public media must not be signed"); }
    }
}
