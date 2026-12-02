package com.nigson.integration.files;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.ChecksumMode;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.Tag;

/** Quarantine bucket access: list versions, HEAD/GET a pinned version, read and write its tags. */
public final class S3ScanObjects implements ScanObjects {
    private final S3Client s3;
    private final String bucket;

    public S3ScanObjects(S3Client s3, String bucket) {
        if (s3 == null || bucket == null || !bucket.matches("[a-z0-9][a-z0-9-]{1,61}[a-z0-9]"))
            throw new IllegalArgumentException("ASSET_SCAN_BUCKET_INVALID");
        this.s3 = s3;
        this.bucket = bucket;
    }

    public List<Version> versions(String prefix) {
        var response = s3.listObjectVersions(r -> r.bucket(bucket).prefix(prefix).maxKeys(10));
        return response.versions().stream()
                .map(v -> new Version(v.key(), v.versionId(), v.lastModified()))
                .filter(v -> v.versionId() != null && !v.versionId().equals("null"))
                .toList();
    }

    public Optional<String> checksum(String key, String versionId) {
        try {
            var head = s3.headObject(r -> r.bucket(bucket).key(key).versionId(versionId).checksumMode(ChecksumMode.ENABLED));
            if (head.checksumSHA256() == null) return Optional.empty();
            return Optional.of(HexFormat.of().formatHex(Base64.getDecoder().decode(head.checksumSHA256())));
        } catch (NoSuchKeyException missing) {
            return Optional.empty();
        } catch (S3Exception e) {
            if (e.statusCode() == 404) return Optional.empty();
            throw e;
        } catch (IllegalArgumentException malformed) {
            return Optional.empty();
        }
    }

    public Optional<String> tag(String key, String versionId, String name) {
        var tags = s3.getObjectTagging(r -> r.bucket(bucket).key(key).versionId(versionId));
        return tags.tagSet().stream().filter(t -> name.equals(t.key())).map(Tag::value).findFirst();
    }

    public void putTag(String key, String versionId, String name, String value) {
        var tags = new ArrayList<Tag>();
        for (var tag : s3.getObjectTagging(r -> r.bucket(bucket).key(key).versionId(versionId)).tagSet())
            if (!name.equals(tag.key())) tags.add(tag);
        tags.add(Tag.builder().key(name).value(value).build());
        s3.putObjectTagging(r -> r.bucket(bucket).key(key).versionId(versionId).tagging(t -> t.tagSet(tags)));
    }

    public InputStream open(String key, String versionId) {
        return s3.getObject(r -> r.bucket(bucket).key(key).versionId(versionId));
    }
}
