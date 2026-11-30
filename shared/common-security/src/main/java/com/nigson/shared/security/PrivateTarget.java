package com.nigson.shared.security;

import java.net.URI;

/**
 * Transport policy for private service-to-service targets ({@code *.internal}) outside
 * local/test. Production and every other environment require HTTPS on the default
 * port. Staging alone may use plain HTTP on the service port: the call stays inside
 * private subnets, is limited by security groups to the declared routes, and still
 * carries the workload token and signed actor assertion.
 */
public final class PrivateTarget {
    private PrivateTarget() {}

    public static boolean transport(String environment, URI target) {
        String scheme = target.getScheme();
        return "https".equals(scheme) || "stage".equals(environment) && "http".equals(scheme);
    }

    /** HTTPS targets keep the default port; staging HTTP targets name the service port. */
    public static boolean port(String environment, URI target) {
        if ("https".equals(target.getScheme())) return target.getPort() == -1;
        return "stage".equals(environment) && target.getPort() > 0 && target.getPort() <= 65535;
    }
}
