package com.nigson.integration.files;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import com.nigson.integration.platform.AuditWriter;
import com.nigson.integration.provider.JobRepository;
import com.nigson.integration.provider.WorkloadIdentity;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.ContainerCredentialsProvider;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.client.config.ClientOverrideConfiguration;
import software.amazon.awssdk.http.apache.ApacheHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.retries.StandardRetryStrategy;
import software.amazon.awssdk.services.s3.S3Client;

/**
 * Upload malware scanning. NIGSON_ASSET_SCANNER selects GuardDuty Malware Protection for S3
 * ("guardduty", the default: read its verdict tags) or the task-local ClamAV sidecar
 * ("clamav": stream each version to clamd at NIGSON_CLAMD_ADDRESS, loopback only). Requires
 * provider jobs (the ASSET_SCAN worker) and explicit NIGSON_ASSET_SCAN_ENABLED=true; without
 * it no handler consumes file.scan.requested and uploads stay quarantined (fail closed).
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = {"NIGSON_PROVIDER_JOBS_ENABLED", "NIGSON_ASSET_SCAN_ENABLED"}, havingValue = "true")
public class FileScanConfiguration {
    private static String required(Environment env, String key) {
        String value = env.getProperty(key, "");
        if (value.isBlank()) throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_REQUIRED");
        return value;
    }

    @Bean(destroyMethod = "close")
    S3Client assetScanS3(Environment env) {
        String app = required(env, "APP_ENV"), region = required(env, "NIGSON_AWS_REGION");
        if (!region.matches("[a-z]{2}(?:-gov)?-[a-z]+-[0-9]")) throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        var builder = S3Client.builder().region(Region.of(region))
                .httpClientBuilder(ApacheHttpClient.builder().connectionTimeout(Duration.ofSeconds(1)).socketTimeout(Duration.ofSeconds(3)).maxConnections(5))
                .overrideConfiguration(ClientOverrideConfiguration.builder().apiCallTimeout(Duration.ofSeconds(5)).apiCallAttemptTimeout(Duration.ofSeconds(4))
                        .retryStrategy(StandardRetryStrategy.builder().maxAttempts(1).build()).build());
        String endpoint = env.getProperty("NIGSON_S3_LOCAL_ENDPOINT", "");
        if (Set.of("local", "test").contains(app)) {
            URI uri = URI.create(endpoint);
            if (!"https".equals(uri.getScheme()) || !Set.of("127.0.0.1", "localhost", "s3-mock").contains(uri.getHost()))
                throw new IllegalArgumentException("LOCAL_S3_TARGET_REQUIRED");
            return builder.endpointOverride(uri).forcePathStyle(true)
                    .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create("mock-local-s3", "mock-local-s3-secret"))).build();
        }
        if (!endpoint.isBlank()) throw new IllegalArgumentException("PRODUCTION_S3_CONFIGURATION_REQUIRED");
        return builder.credentialsProvider(ContainerCredentialsProvider.builder().build()).build();
    }

    @Bean
    AssetVerdicts assetVerdicts(Environment env, S3Client s3) {
        long hours = env.getProperty("NIGSON_ASSET_SCAN_DEADLINE_HOURS", Long.class, 6L);
        if (hours < 1 || hours > 72) throw new IllegalArgumentException("ASSET_SCAN_CONFIGURATION_INVALID");
        String app = required(env, "APP_ENV");
        var objects = new S3ScanObjects(s3, required(env, "NIGSON_S3_QUARANTINE_BUCKET"));
        return switch (env.getProperty("NIGSON_ASSET_SCANNER", "guardduty")) {
            case "guardduty" -> new GuardDutyVerdicts(app, objects, Clock.systemUTC(), Duration.ofHours(hours));
            case "clamav" -> new ClamavVerdicts(app, objects, new Clamd(env.getProperty("NIGSON_CLAMD_ADDRESS", "127.0.0.1:3310"), Duration.ofSeconds(60)),
                    Clock.systemUTC(), Duration.ofHours(hours));
            default -> throw new IllegalArgumentException("ASSET_SCANNER_INVALID");
        };
    }

    @Bean
    AssetScanHandler assetScanHandler(Environment env, AssetVerdicts verdicts, WorkloadIdentity identity) {
        // Experience uploads (distributor proof, content files) are reported when its private URL is set.
        String experience = env.getProperty("NIGSON_EXPERIENCE_BASE_URL", "");
        return new AssetScanHandler(required(env, "APP_ENV"), required(env, "NIGSON_COMMERCE_BASE_URL"), experience.isBlank() ? null : experience, verdicts, identity::token);
    }

    @Bean
    FileScanRequestedHandler fileScanRequestedHandler(JobRepository jobs, AuditWriter audit) {
        return new FileScanRequestedHandler(jobs, audit);
    }
}
