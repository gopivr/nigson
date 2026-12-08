package com.nigson.commerce.security;
import com.nigson.shared.security.ActorAssertion;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

/** ADR-037 guest-checkout session record, codec round trip and route allowlist. */
class GuestSessionTest {
 static final Instant NOW=Instant.parse("2026-12-08T10:00:00Z");
 static final String CSRF="A".repeat(43);

 @Test void guestRecordIsTokenlessAndBoundToItsParty(){
  UUID party=UUID.randomUUID();var guest=SessionRecord.guest(party,NOW,CSRF);
  assertThat(guest.guest()).isTrue();assertThat(guest.issuer()).isEqualTo(ActorAssertion.GUEST_ISSUER);assertThat(guest.subject()).isEqualTo(party.toString());
  assertThat(guest.accessToken()).isNull();assertThat(guest.absoluteExpiry()).isEqualTo(NOW.plusSeconds(43200));
  // Guest issuer with provider tokens, a foreign subject, MFA or a refreshing state is refused.
  assertThatThrownBy(()->new SessionRecord(1,party,ActorAssertion.GUEST_ISSUER,party.toString(),NOW,null,"access","refresh",NOW.plusSeconds(43200),CSRF,SessionRecord.TokenState.READY)).hasMessage("SESSION_RECORD_REJECTED");
  assertThatThrownBy(()->new SessionRecord(1,party,ActorAssertion.GUEST_ISSUER,UUID.randomUUID().toString(),NOW,null,null,null,NOW.plusSeconds(43200),CSRF,SessionRecord.TokenState.READY)).hasMessage("SESSION_RECORD_REJECTED");
  assertThatThrownBy(()->new SessionRecord(1,party,ActorAssertion.GUEST_ISSUER,party.toString(),NOW,NOW,null,null,NOW.plusSeconds(43200),CSRF,SessionRecord.TokenState.READY)).hasMessage("SESSION_RECORD_REJECTED");
  assertThatThrownBy(()->guest.withState(SessionRecord.TokenState.REFRESHING)).hasMessage("SESSION_RECORD_REJECTED");
  // Account (Keycloak) records still require both provider tokens.
  assertThatThrownBy(()->new SessionRecord(1,party,"https://identity.synthetic.test/realms/nigson","subject",NOW,null,null,null,NOW.plusSeconds(300),CSRF,SessionRecord.TokenState.READY)).hasMessage("SESSION_RECORD_REJECTED");
  assertThat(new SessionRecord(1,party,"https://identity.synthetic.test/realms/nigson","subject",NOW,null,"a","r",NOW.plusSeconds(300),CSRF,SessionRecord.TokenState.READY).guest()).isFalse();
 }

 @Test void guestRecordSurvivesTheEncryptedSessionCodec(){
  byte[] key=new byte[32];new java.security.SecureRandom().nextBytes(key);var codec=new SessionCodec("v1",Map.of("v1",key));
  var guest=SessionRecord.guest(UUID.randomUUID(),NOW,CSRF);
  assertThat(codec.decode(codec.encode(guest))).isEqualTo(guest);
 }

 @Test void guestSessionsReachOnlyShoppingAndCheckoutRoutes(){
  String id=UUID.randomUUID().toString(),sku=UUID.randomUUID().toString();
  for(var allowed:List.of(List.of("POST","/api/v1/carts"),List.of("GET","/api/v1/carts/"+id),List.of("PUT","/api/v1/carts/"+id+"/lines/"+sku),List.of("DELETE","/api/v1/carts/"+id+"/lines/"+sku),
    List.of("POST","/api/v1/carts/"+id+"/delivery-quotes"),List.of("POST","/api/v1/me/addresses"),List.of("DELETE","/api/v1/me/addresses/"+id),List.of("PUT","/api/v1/me/guest-contact"),
    List.of("POST","/api/v1/checkout/quotes"),List.of("POST","/api/v1/checkout/attempts"),List.of("GET","/api/v1/orders/"+id),List.of("GET","/api/v1/orders/"+id+"/payment"),List.of("POST","/bff/logout")))
   assertThat(TrustFilter.guestRoute(allowed.get(0),allowed.get(1))).as(allowed.toString()).isTrue();
  for(var denied:List.of(List.of("GET","/api/v1/me"),List.of("PATCH","/api/v1/me"),List.of("GET","/api/v1/orders"),List.of("POST","/api/v1/orders/"+id+"/returns"),List.of("GET","/api/v1/me/organizations"),
    List.of("GET","/api/v1/staff/orders"),List.of("POST","/api/v1/carts/"+id),List.of("GET","/api/v1/carts/"+id+"/../x"),List.of("GET","/api/v1/me/wishlist"),List.of("POST","/api/v1/quotes"),List.of("GET","/api/v1/orders/"+id+"/returns")))
   assertThat(TrustFilter.guestRoute(denied.get(0),denied.get(1))).as(denied.toString()).isFalse();
 }
}
