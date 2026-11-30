FROM quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3 AS builder
ENV KC_DB=postgres KC_HEALTH_ENABLED=true KC_METRICS_ENABLED=true KC_HTTP_MANAGEMENT_HEALTH_ENABLED=true KC_EVENT_METRICS_USER_ENABLED=true
RUN /opt/keycloak/bin/kc.sh build --db=postgres --health-enabled=true --metrics-enabled=true --http-management-health-enabled=true --event-metrics-user-enabled=true

FROM quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3
COPY --from=builder /opt/keycloak/ /opt/keycloak/
# Fail the build if the pinned runtime cannot provision its private target TLS.
RUN command -v keytool && command -v od && command -v tr
COPY --chown=1000:0 --chmod=0550 infrastructure/docker/keycloak/production-entrypoint.sh /opt/keycloak/bin/nigson-start
# Nigson-branded login pages (the same theme local Compose mounts); selected by the realm policy.
COPY --chown=1000:0 infrastructure/docker/keycloak/themes/nigson /opt/keycloak/themes/nigson
# ECS bind mounts default to root-owned 0755 unless declared image metadata
# supplies ownership. Vert.x/Quarkus need /tmp for bootstrap and normal startup.
USER 0
RUN mkdir -p /tmp /opt/keycloak/data && chown 1000:0 /tmp /opt/keycloak/data && chmod 0700 /tmp
VOLUME ["/opt/keycloak/data", "/tmp"]
USER 1000:0
ENTRYPOINT ["/opt/keycloak/bin/nigson-start"]
CMD ["start", "--optimized"]
