package com.nigson.integration.files;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Set;

/**
 * Minimal clamd client for the task-local ClamAV sidecar: streams bytes with zINSTREAM and
 * hashes exactly what was sent, so the verdict is bound to the declared checksum.
 * Unreachable or erroring clamd throws (the caller retries); only definite answers return.
 */
public final class Clamd {
    /** NO_THREATS_FOUND, THREATS_FOUND or UNSUPPORTED (too large to scan), with the streamed SHA-256. */
    public record Scan(String status, String sha256) {}

    private static final int CHUNK = 64 * 1024;
    private final InetSocketAddress address;
    private final Duration timeout;

    public Clamd(String hostPort, Duration timeout) {
        int colon = hostPort == null ? -1 : hostPort.lastIndexOf(':');
        if (colon < 1 || timeout == null || timeout.isNegative() || timeout.isZero())
            throw new IllegalArgumentException("CLAMD_ADDRESS_INVALID");
        String host = hostPort.substring(0, colon);
        int port;
        try { port = Integer.parseInt(hostPort.substring(colon + 1)); }
        catch (NumberFormatException invalid) { throw new IllegalArgumentException("CLAMD_ADDRESS_INVALID"); }
        // The scanner is a sidecar in the same task: never send customer files off the task.
        if (!Set.of("127.0.0.1", "localhost").contains(host) || port < 1 || port > 65535)
            throw new IllegalArgumentException("CLAMD_ADDRESS_INVALID");
        this.address = new InetSocketAddress("127.0.0.1", port);
        this.timeout = timeout;
    }

    public Scan scan(InputStream bytes, long maxBytes) {
        MessageDigest sha;
        try { sha = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
        try (var socket = new Socket()) {
            socket.connect(address, 2000);
            socket.setSoTimeout((int) Math.min(Integer.MAX_VALUE, timeout.toMillis()));
            OutputStream out = socket.getOutputStream();
            out.write("zINSTREAM\0".getBytes(StandardCharsets.US_ASCII));
            byte[] buffer = new byte[CHUNK];
            long total = 0;
            boolean tooLarge = false;
            try {
                for (int n; (n = bytes.read(buffer)) > 0; ) {
                    total += n;
                    if (total > maxBytes) { tooLarge = true; break; }
                    sha.update(buffer, 0, n);
                    out.write(new byte[] {(byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n});
                    out.write(buffer, 0, n);
                }
                out.write(new byte[4]);
                out.flush();
            } catch (IOException closedEarly) {
                // clamd closes the stream when it exceeds StreamMaxLength; its reply says so.
                String reply = reply(socket.getInputStream());
                if (reply.contains("size limit exceeded")) return new Scan("UNSUPPORTED", null);
                throw closedEarly;
            }
            if (tooLarge) return new Scan("UNSUPPORTED", null);
            String reply = reply(socket.getInputStream());
            String digest = HexFormat.of().formatHex(sha.digest());
            if (reply.equals("stream: OK")) return new Scan("NO_THREATS_FOUND", digest);
            if (reply.startsWith("stream: ") && reply.endsWith(" FOUND")) return new Scan("THREATS_FOUND", digest);
            if (reply.contains("size limit exceeded")) return new Scan("UNSUPPORTED", null);
            throw new IllegalStateException("CLAMD_ERROR");
        } catch (IOException unavailable) {
            throw new UncheckedIOException("CLAMD_UNAVAILABLE", unavailable);
        }
    }

    private static String reply(InputStream in) throws IOException {
        var reply = new ByteArrayOutputStream();
        for (int b; (b = in.read()) != -1 && b != 0; ) {
            if (reply.size() >= 4096) throw new IOException("CLAMD_REPLY_TOO_LONG");
            reply.write(b);
        }
        return reply.toString(StandardCharsets.US_ASCII).trim();
    }
}
