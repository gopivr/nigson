package com.nigson.commerce.session;
import java.time.Instant;import java.util.*;
public record SessionView(boolean authenticated,UUID partyId,String displayName,List<String> roles,List<Membership> organizationMemberships,Instant expiresAt,String csrfToken) {
 /** partnerType: DISTRIBUTOR, WHOLESALE or AFFILIATE while the organization's entitlement is ACTIVE; otherwise null. */
 public record Membership(UUID organizationId,String role,String partnerType){}
 public static SessionView anonymous(){return new SessionView(false,null,null,List.of(),List.of(),null,null);}
}
