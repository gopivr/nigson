package com.nigson.shared.security;

import java.net.URI;

/**
 * Transport policy for private service-to-service targets ({@code *.internal}) outside
 * local/test. HTTPS targets use the default port. The managed ECS environments (stage
 * and prod) may also use plain HTTP on the service port: the call stays inside private
 * subnets, is limited by security groups to the declared routes, and still carries the
 * workload token and signed actor assertion. Other environments require HTTPS.
 */
public final class PrivateTarget {
    private PrivateTarget() {}

    private static boolean managed(String environment) {
        return "stage".equals(environment) || "prod".equals(environment);
    }

    public static boolean transport(String environment, URI target) {
        String scheme = target.getScheme();
        return "https".equals(scheme) || managed(environment) && "http".equals(scheme);
    }

    /** HTTPS targets keep the default port; managed-environment HTTP targets name the service port. */
    public static boolean port(String environment, URI target) {
        if ("https".equals(target.getScheme())) return target.getPort() == -1;
        return managed(environment) && target.getPort() > 0 && target.getPort() <= 65535;
    }
}
