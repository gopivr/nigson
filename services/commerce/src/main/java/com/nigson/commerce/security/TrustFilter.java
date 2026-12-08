package com.nigson.commerce.security;

import java.io.IOException;
import java.util.*;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import com.nigson.shared.security.*;
import com.nigson.shared.problem.ProblemCode;
import com.nigson.commerce.platform.ProblemWriter;

/**
 * Separates private workload proof from browser cookies. Domain routes still
 * deny by default.
 */
public final class TrustFilter extends OncePerRequestFilter {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(TrustFilter.class);
    private final PrivateWorkload privateTrust;
    private final JdbcSessionTrust sessions;
    private final SessionCookies cookies;
    private final CommerceAuthority authority;
    private final ProblemWriter problems;
    private final BrowserBoundary browser;

    public TrustFilter(PrivateWorkload privateTrust, JdbcSessionTrust sessions, SessionCookies cookies,
            CommerceAuthority authority, ProblemWriter problems, BrowserBoundary browser) {
        this.privateTrust = privateTrust;
        this.sessions = sessions;
        this.cookies = cookies;
        this.authority = authority;
        this.problems = problems;
        this.browser = browser;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest forwarded = req;
        String stage = "browser_boundary";
        try {
            browser.check(req, res);
            stage = "credential_parameters";
            if (req.getParameterMap().containsKey("access_token") || req.getParameterMap().containsKey("id_token")
                    || req.getParameterMap().containsKey("refresh_token"))
                throw ActorAssertion.denied();
            stage = "route_trust";
            boolean internal = req.getRequestURI().startsWith("/internal/");
            if (req.getMethod().equals("OPTIONS") && req.getHeader("Origin") != null && !internal
                    && (req.getRequestURI().startsWith("/bff/") || req.getRequestURI().startsWith("/api/v1/"))) {
                if (single(req, "Authorization") != null || single(req, "X-Nigson-Actor") != null)
                    throw ActorAssertion.denied();
                res.setStatus(204);
                return;
            }
            Object proof = null;
            if (internal) {
                if (req.getCookies() != null && cookies.read(req) != null)
                    throw ActorAssertion.denied();
                String authorization = single(req, "Authorization"), actor = single(req, "X-Nigson-Actor");
                UUID correlation = com.nigson.shared.observability.WireContext.current() == null
                        ? com.nigson.shared.observability.WireContext.correlation(req.getHeader("X-Correlation-ID"))
                        : com.nigson.shared.observability.WireContext.current().correlationId;
                var body = new PrivateBody(req);
                forwarded = body;
                proof = privateTrust.verify(req.getRemoteAddr(), req.getMethod(), req.getRequestURI(), authorization,
                        actor, correlation, body.hash());
            } else {
                stage = "browser_credentials";
                if (single(req, "X-Nigson-Actor") != null || single(req, "Authorization") != null)
                    throw ActorAssertion.denied();
                boolean publicRead = req.getMethod().equals("GET") && (Set
                        .of("/api/v1/catalogue/products", "/api/v1/catalogue/categories", "/api/v1/catalogue/brands",
                                "/api/v1/markets")
                        .contains(req.getRequestURI())
                        || req.getRequestURI()
                                .matches("/api/v1/catalogue/products/[a-fA-F0-9-]{36}(?:/recommendations)?")
                        || req.getRequestURI().matches("/api/v1/affiliate-links/[a-f0-9]{32}")
                        || req.getRequestURI().matches("/api/v1/catalogue/skus/[a-fA-F0-9-]{36}/price")
                                && !req.getParameterMap().containsKey("organizationId"));
                boolean providerCallback = req.getMethod().equals("POST")
                        && Set.of("/api/v1/webhooks/payments/paystack", "/wh/paystack",
                                "/api/v1/webhooks/notifications/twilio/status").contains(req.getRequestURI());
                if (req.getRequestURI().equals("/api/v1/webhooks/notifications/twilio/status")
                        && (req.getHeader("Origin") != null || req.getCookies() != null))
                    throw ActorAssertion.denied();
                stage = "session_cookie";
                // Price reads are public for guests, but personalized for a valid browser session.
                // A supplied invalid session must fail closed, never silently quote retail.
                boolean personalizedPrice = req.getMethod().equals("GET")
                        && req.getRequestURI().matches("/api/v1/catalogue/skus/[a-fA-F0-9-]{36}/price");
                String id = providerCallback || publicRead && !personalizedPrice ? null : cookies.read(req);
                // A signed-in page whose API calls arrive without the session cookie (browser or CDN
                // dropped it): record only whether any Cookie header arrived.
                if (id == null && !providerCallback && !publicRead && req.getRequestURI().startsWith("/api/v1/me"))
                    LOG.warn("BFF_REQUEST_WITHOUT_SESSION cookieHeader={} method={}", req.getHeader("Cookie") != null, req.getMethod());
                // Login/callback/session public controllers (next task) explicitly invoke their
                // own typed flow.
                if (id != null && (!publicRead || personalizedPrice) && !Set.of("/bff/login", "/bff/callback", "/bff/session", "/bff/register", "/bff/guest")
                        .contains(req.getRequestURI())) {
                    stage = "session_authority";
                    var record = sessions.read(id, true);
                    // ADR-037: a guest-checkout session reaches only the shopping and checkout routes.
                    if (record.guest() && !guestRoute(req.getMethod(), req.getRequestURI()))
                        throw ActorAssertion.denied();
                    if (Set.of("POST", "PUT", "PATCH", "DELETE").contains(req.getMethod()))
                        sessions.csrf(record, single(req, "X-CSRF-TOKEN"));
                    proof = authority.resolve(record, null, Set.of());
                }
            }
            if (proof != null)
                SecurityContextHolder.getContext()
                        .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(proof, null, List.of()));
        } catch (RuntimeException denied) {
            if ("/bff/callback".equals(req.getRequestURI()))
                LOG.warn("BFF_CALLBACK_FILTER_REJECTED stage={}", stage);
            // Which check refused the request (no cookie, token or customer values are logged).
            else if (stage.startsWith("session_"))
                LOG.warn("BFF_REQUEST_REJECTED stage={} reason={} method={}", stage, denied.getClass().getSimpleName(), req.getMethod());
            // A price read with an invalid session still fails closed (never silently retail), but the
            // stale cookie is cleared so the browser's next read is an ordinary guest request.
            if (Set.of("session_cookie", "session_authority").contains(stage) && req.getMethod().equals("GET")
                    && req.getRequestURI().matches("/api/v1/catalogue/skus/[a-fA-F0-9-]{36}/price"))
                cookies.clear(req, res);
            problems.write(req, res, ProblemCode.AUTH_REQUIRED, List.of());
            return;
        }
        chain.doFilter(forwarded, res);
    }

    private static final String ID = "[a-fA-F0-9-]{36}";
    private static final List<Map.Entry<String, String>> GUEST_ROUTES = List.of(
            Map.entry("POST", "/api/v1/carts"),
            Map.entry("GET", "/api/v1/carts/" + ID),
            Map.entry("PUT", "/api/v1/carts/" + ID + "/lines/" + ID),
            Map.entry("DELETE", "/api/v1/carts/" + ID + "/lines/" + ID),
            Map.entry("POST", "/api/v1/carts/" + ID + "/delivery-quotes"),
            Map.entry("GET", "/api/v1/catalogue/skus/" + ID + "/price"),
            Map.entry("GET", "/api/v1/me/addresses"),
            Map.entry("POST", "/api/v1/me/addresses"),
            Map.entry("PATCH", "/api/v1/me/addresses/" + ID),
            Map.entry("DELETE", "/api/v1/me/addresses/" + ID),
            Map.entry("POST", "/api/v1/me/addresses/" + ID + "/delivery-coverage"),
            Map.entry("PUT", "/api/v1/me/guest-contact"),
            Map.entry("POST", "/api/v1/checkout/quotes"),
            Map.entry("POST", "/api/v1/checkout/attempts"),
            Map.entry("GET", "/api/v1/orders/" + ID),
            Map.entry("GET", "/api/v1/orders/" + ID + "/payment"),
            Map.entry("GET", "/api/v1/orders/" + ID + "/tracking"),
            Map.entry("POST", "/api/v1/orders/" + ID + "/cancellation"),
            Map.entry("POST", "/bff/logout"));

    /** Deny by default: everything else (account, returns, wishlist, reviews, partner, staff) requires sign-in. */
    static boolean guestRoute(String method, String path) {
        if (path == null || path.length() > 200)
            return false;
        for (var route : GUEST_ROUTES)
            if (route.getKey().equals(method) && path.matches(route.getValue()))
                return true;
        return false;
    }

    private static String single(HttpServletRequest req, String name) {
        var values = Collections.list(req.getHeaders(name));
        if (values.size() > 1)
            throw ActorAssertion.denied();
        return values.isEmpty() ? null : values.getFirst();
    }
}
