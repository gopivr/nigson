package com.nigson.commerce.session;
import java.time.Instant;import java.util.*;
/** guest=true is an ADR-037 guest-checkout session: authenticated stays false, but the CSRF token and expiry are returned. */
public record SessionView(boolean authenticated,UUID partyId,String displayName,List<String> roles,List<Membership> organizationMemberships,Instant expiresAt,String csrfToken,boolean guest) {
 /** partnerType: DISTRIBUTOR, WHOLESALE or AFFILIATE while the organization's entitlement is ACTIVE; otherwise null. */
 public record Membership(UUID organizationId,String role,String partnerType){}
 public static SessionView anonymous(){return new SessionView(false,null,null,List.of(),List.of(),null,null,false);}
}
