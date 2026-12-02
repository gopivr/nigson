# ClamAV scanner sidecar for the Integration task (prod upload scanning).
# The _base image carries no signatures: freshclam downloads them at start.
FROM clamav/clamav:1.4.6_base@sha256:14efa1231ffcfe43d6986a861ef98154f804318fcbd30b5831a687118f94284d
COPY infrastructure/docker/clamav/clamd.conf /etc/clamav/clamd.conf
COPY infrastructure/docker/clamav/freshclam.conf /etc/clamav/freshclam.conf
COPY --chmod=0755 infrastructure/docker/clamav/start.sh /usr/local/bin/nigson-clamav
# ECS bind mounts inherit these declared volumes' non-root ownership.
RUN mkdir -p /var/lib/clamav /tmp && rm -rf /var/lib/clamav/* \
    && chown 10001:10001 /var/lib/clamav /tmp && chmod 0700 /var/lib/clamav /tmp
VOLUME ["/var/lib/clamav", "/tmp"]
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/nigson-clamav"]
