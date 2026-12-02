package com.nigson.integration.files;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nigson.integration.files.GuardDutyScanTest.Bucket;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/** The ClamAV sidecar path against an in-memory bucket and a stub clamd speaking zINSTREAM. */
class ClamavScanTest {
    static final Instant NOW = GuardDutyScanTest.NOW;
    static final UUID ASSET = GuardDutyScanTest.ASSET;
    static final String KEY = GuardDutyScanTest.KEY;
    static final byte[] CLEAN = "harmless product photo bytes".getBytes(StandardCharsets.UTF_8);
    static final byte[] EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*".getBytes(StandardCharsets.US_ASCII);

    ServerSocket server;
    final CopyOnWriteArrayList<byte[]> received = new CopyOnWriteArrayList<>();
    final AtomicReference<String> forcedReply = new AtomicReference<>();

    @AfterEach void stop() throws Exception { if (server != null) server.close(); }

    static String sha(byte[] bytes) throws Exception { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }

    /** Answers like clamd: FOUND for the EICAR test string, OK otherwise. */
    String startClamd() throws Exception {
        server = new ServerSocket(0, 10, InetAddress.getLoopbackAddress());
        Thread.ofVirtual().start(() -> {
            while (!server.isClosed()) {
                try (var socket = server.accept()) {
                    var in = new DataInputStream(socket.getInputStream());
                    byte[] command = new byte[10];
                    in.readFully(command);
                    assertThat(new String(command, StandardCharsets.US_ASCII)).isEqualTo("zINSTREAM\0");
                    var body = new ByteArrayOutputStream();
                    for (int n; (n = in.readInt()) > 0; ) body.write(in.readNBytes(n));
                    received.add(body.toByteArray());
                    String reply = forcedReply.get() != null ? forcedReply.get()
                            : new String(body.toByteArray(), StandardCharsets.US_ASCII).contains("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") ? "stream: Win.Test.EICAR_HDB-1 FOUND" : "stream: OK";
                    socket.getOutputStream().write((reply + "\0").getBytes(StandardCharsets.US_ASCII));
                } catch (Exception closed) { return; }
            }
        });
        return "127.0.0.1:" + server.getLocalPort();
    }

    ClamavVerdicts verdicts(Bucket bucket, String address) {
        return new ClamavVerdicts("test", bucket, new Clamd(address, Duration.ofSeconds(5)), Clock.fixed(NOW, ZoneOffset.UTC), Duration.ofHours(6));
    }

    @Test
    void cleanBytesAreScannedOnceAndTheVerdictIsRecordedOnTheVersion() throws Exception {
        String sum = sha(CLEAN);
        var bucket = new Bucket().upload(KEY, "v1", sum, NOW).content(KEY, "v1", CLEAN);
        var verdicts = verdicts(bucket, startClamd());
        assertThat(verdicts.verdict("commerce", ASSET, sum)).isEqualTo(new AssetVerdicts.Verdict(AssetVerdicts.Result.CLEAN, null));
        assertThat(bucket.tag(KEY, "v1", ClamavVerdicts.TAG)).contains("NO_THREATS_FOUND");
        assertThat(received).hasSize(1);
        assertThat(received.getFirst()).isEqualTo(CLEAN);
        // A retry or reconciliation reads the recorded verdict instead of rescanning.
        forcedReply.set("stream: Changed.Signature FOUND");
        assertThat(verdicts.verdict("commerce", ASSET, sum).result()).isEqualTo(AssetVerdicts.Result.CLEAN);
        assertThat(bucket.opened.get()).isEqualTo(1);
        assertThat(verdicts.scannerVersion()).isEqualTo(ClamavVerdicts.SCANNER_VERSION);
    }

    @Test
    void malwareIsRejected() throws Exception {
        String sum = sha(EICAR);
        var bucket = new Bucket().upload(KEY, "v1", sum, NOW).content(KEY, "v1", EICAR);
        assertThat(verdicts(bucket, startClamd()).verdict("commerce", ASSET, sum)).isEqualTo(new AssetVerdicts.Verdict(AssetVerdicts.Result.REJECTED, "MALWARE_DETECTED"));
        assertThat(bucket.tag(KEY, "v1", ClamavVerdicts.TAG)).contains("THREATS_FOUND");
    }

    @Test
    void scannedBytesMustMatchTheDeclaredChecksum() throws Exception {
        String sum = sha(CLEAN);
        // HEAD reports the declared checksum, but the bytes served differ.
        var bucket = new Bucket().upload(KEY, "v1", sum, NOW).content(KEY, "v1", EICAR);
        assertThat(verdicts(bucket, startClamd()).verdict("commerce", ASSET, sum).reasonCode()).isEqualTo("CHECKSUM_MISMATCH");
    }

    @Test
    void sizeLimitAndClamdErrors() throws Exception {
        String sum = sha(CLEAN);
        String address = startClamd();
        forcedReply.set("INSTREAM size limit exceeded. ERROR");
        var bucket = new Bucket().upload(KEY, "v1", sum, NOW).content(KEY, "v1", CLEAN);
        assertThat(verdicts(bucket, address).verdict("commerce", ASSET, sum).reasonCode()).isEqualTo("SCAN_UNSUPPORTED");
        // Any other clamd error is transient: wait and retry, record nothing.
        forcedReply.set("Can't allocate memory ERROR");
        var other = new Bucket().upload(KEY, "v1", sum, NOW).content(KEY, "v1", CLEAN);
        assertThat(verdicts(other, address).verdict("commerce", ASSET, sum).result()).isEqualTo(AssetVerdicts.Result.PENDING);
        assertThat(other.tag(KEY, "v1", ClamavVerdicts.TAG)).isEmpty();
    }

    @Test
    void unavailableScannerWaitsThenRejectsAfterTheDeadline() throws Exception {
        String sum = sha(CLEAN);
        var closed = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
        String address = "127.0.0.1:" + closed.getLocalPort();
        closed.close();
        var fresh = new Bucket().upload(KEY, "v1", sum, NOW).content(KEY, "v1", CLEAN);
        assertThat(verdicts(fresh, address).verdict("commerce", ASSET, sum).result()).isEqualTo(AssetVerdicts.Result.PENDING);
        assertThat(fresh.tag(KEY, "v1", ClamavVerdicts.TAG)).isEmpty();
        var overdue = new Bucket().upload(KEY, "v1", sum, NOW.minus(Duration.ofHours(7))).content(KEY, "v1", CLEAN);
        assertThat(verdicts(overdue, address).verdict("commerce", ASSET, sum).reasonCode()).isEqualTo("SCAN_TIMEOUT");
        assertThat(overdue.tag(KEY, "v1", ClamavVerdicts.TAG)).contains("SCAN_TIMEOUT");
    }

    @Test
    void sharesTheGuardDutyLookupRulesAndOnlyTalksToLoopback() throws Exception {
        String sum = sha(CLEAN);
        String address = startClamd();
        assertThat(verdicts(new Bucket(), address).verdict("commerce", ASSET, sum).result()).isEqualTo(AssetVerdicts.Result.PENDING);
        assertThat(verdicts(new Bucket().upload(KEY, "v1", sum, NOW).upload(KEY, "v2", sum, NOW), address).verdict("commerce", ASSET, sum).reasonCode()).isEqualTo("AMBIGUOUS_OBJECT_VERSION");
        assertThat(received).isEmpty();
        for (String bad : new String[] {"10.0.0.5:3310", "clamav.example.com:3310", "127.0.0.1", "127.0.0.1:0", ":3310"})
            assertThatThrownBy(() -> new Clamd(bad, Duration.ofSeconds(1))).hasMessage("CLAMD_ADDRESS_INVALID");
    }
}
