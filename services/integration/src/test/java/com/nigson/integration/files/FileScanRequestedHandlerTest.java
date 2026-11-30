package com.nigson.integration.files;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nigson.integration.provider.JobRepository;
import com.nigson.integration.provider.JobValues;
import com.nigson.shared.events.EventCodec;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

/** EVT-025 becomes one ASSET_SCAN job keyed by owner, scan command and checksum. */
class FileScanRequestedHandlerTest {
    static final String ASSET = "0198c2a4-1b2c-7d3e-8f90-123456789abc", COMMAND = "0198c2a4-0000-7000-8000-000000000001", SUM = "c".repeat(64);
    final List<Object[]> enqueued = new ArrayList<>();
    final JdbcTemplate jdbc = new JdbcTemplate() { @Override public void execute(String sql) {} };

    FileScanRequestedHandler handler() {
        var jobs = (JobRepository) Proxy.newProxyInstance(JobRepository.class.getClassLoader(), new Class<?>[] {JobRepository.class}, (proxy, method, args) -> {
            if (!method.getName().equals("enqueueTracked")) throw new UnsupportedOperationException(method.getName());
            enqueued.add(args);
            var record = new JobRepository.Record(UUID.randomUUID(), 0, (JobValues.Kind) args[0], (String) args[1], (String) args[2], (UUID) args[3], JobValues.State.PENDING, 0, Instant.now(), null, null);
            return new JobRepository.Created(record, false);
        });
        return new FileScanRequestedHandler(jobs, null);
    }

    static tools.jackson.databind.JsonNode event(String producer, String owner, String asset, String checksum) {
        return EventCodec.JSON.readTree("{\"event_id\":\"" + COMMAND + "\",\"event_type\":\"file.scan.requested.v1\",\"producer\":\"" + producer + "\",\"aggregate_id\":\"" + ASSET
                + "\",\"correlation_id\":\"" + UUID.randomUUID() + "\",\"payload\":{\"owner_service\":\"" + owner + "\",\"asset_id\":\"" + asset + "\",\"checksum_sha256\":\"" + checksum + "\"}}");
    }

    @Test
    void persistsOneScanJobPerCommand() {
        assertThat(handler().handle(jdbc, event("commerce", "commerce", ASSET, SUM))).isEqualTo("APPLIED");
        assertThat(enqueued).hasSize(1);
        var args = enqueued.getFirst();
        assertThat(args[0]).isEqualTo(JobValues.Kind.ASSET_SCAN);
        assertThat(args[1]).isEqualTo("asset-scan:commerce:" + COMMAND + ":" + SUM);
        assertThat(((String) args[1]).length()).isLessThanOrEqualTo(180);
        assertThat(args[2]).isEqualTo("commerce");
        assertThat(args[3]).isEqualTo(UUID.fromString(ASSET));
    }

    @Test
    void rejectsMismatchedOwnersAssetsAndChecksums() {
        var handler = handler();
        assertThatThrownBy(() -> handler.handle(jdbc, event("commerce", "experience", ASSET, SUM))).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> handler.handle(jdbc, event("commerce", "commerce", UUID.randomUUID().toString(), SUM))).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> handler.handle(jdbc, event("commerce", "commerce", ASSET, "fixture"))).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> handler.handle(jdbc, event("ai", "ai", ASSET, SUM))).isInstanceOf(RuntimeException.class);
        assertThat(enqueued).isEmpty();
    }
}
