package com.nigson.integration.carrier;

import com.nigson.integration.providers.*;
import com.nigson.integration.platform.*;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.*;
import java.util.*;import java.time.*;import java.math.*;
import org.junit.jupiter.api.Test;
import static org.mockito.Mockito.*;
import static org.assertj.core.api.Assertions.*;

class PandagoCoverageTest {
 private final PandagoAdapter provider=mock(PandagoAdapter.class);
 private final GeocodingProvider geocoder=mock(GeocodingProvider.class);
 private final PlatformStore store=mock(PlatformStore.class);
 private final AuditWriter audit=mock(AuditWriter.class);
 private final Clock clock=Clock.fixed(Instant.parse("2026-12-05T12:00:00Z"),ZoneOffset.UTC);
 private PrivateWorkload.Proof proof(String api){var route=PrivateWorkload.ROUTES.stream().filter(r->r.api().equals(api)).findFirst().orElseThrow();return new PrivateWorkload.Proof(route.client(),"test-service",route,new ActorAssertion.Actor(UUID.randomUUID(),"http://localhost/realms/test","test-user",null,Set.of("CUSTOMER"),Set.of(route.scope()),null));}
 private CarrierValues.CoverageInput pinned(){return new CarrierValues.CoverageInput("12 Test street",null,"Lagos","Lagos",null,"NG",new BigDecimal("6.5"),new BigDecimal("3.4"));}
 private PandagoQuoteService service(Instant approvedUntil){return new PandagoQuoteService(provider,store,audit,clock,"test-approval",approvedUntil,geocoder);}
 private PandagoQuoteService service(){return service(clock.instant().plusSeconds(600));}

 @Test void routeIsAPrivateCommerceWorkloadOnTheQuoteScope(){
  var route=PrivateWorkload.ROUTES.stream().filter(r->r.api().equals("API-248")).findFirst().orElseThrow();
  assertThat(route.path()).isEqualTo("/internal/v1/carrier/coverage");assertThat(route.client()).isEqualTo("nigson-commerce");assertThat(route.owner()).isEqualTo("integration");assertThat(route.scope()).isEqualTo("carrier.quote_WITH_SIGNED_ACTOR");
 }
 @Test void pricedPinnedPointIsDeliverableWithoutLookupOrPersistence(){
  when(provider.quote(any(),isNull())).thenReturn(new PandagoAdapter.Quote("q",new BigDecimal("900.00"),"NGN",clock.instant().plusSeconds(300),"1".repeat(64)));
  var result=service().coverage(proof("API-248"),pinned());
  assertThat(result.status()).isEqualTo("DELIVERABLE");assertThat(result.checkedAt()).isEqualTo(clock.instant());
  verify(provider).quote(argThat(l->l.latitude().compareTo(new BigDecimal("6.5"))==0&&l.address().equals("12 Test street, Lagos, Lagos")),isNull());
  verifyNoInteractions(geocoder,store,audit);verify(provider,never()).estimate(any(),any(),any(),any(),any());
 }
 @Test void providerRefusalIsNotServiceable(){
  when(provider.quote(any(),isNull())).thenThrow(new ProviderHttp.Failure("PROVIDER_HTTP_422",false,422));
  assertThat(service().coverage(proof("API-248"),pinned()).status()).isEqualTo("NOT_SERVICEABLE");
 }
 @Test void outageAndUncertainResponsesAreNotReportedAsOutOfArea(){
  when(provider.quote(any(),isNull())).thenThrow(new ProviderHttp.Failure("PROVIDER_HTTP_503",false,503));
  assertThatThrownBy(()->service().coverage(proof("API-248"),pinned())).isInstanceOf(ProviderHttp.Failure.class);
  reset(provider);when(provider.quote(any(),isNull())).thenThrow(new ProviderHttp.Failure("PROVIDER_HTTP_422",true,422));
  assertThatThrownBy(()->service().coverage(proof("API-248"),pinned())).isInstanceOf(ProviderHttp.Failure.class);
 }
 @Test void unpinnedAddressIsGeocodedAndLookupFailurePropagatesWithoutProviderCall(){
  when(geocoder.resolve(any())).thenThrow(new Problem.Failure(ProblemCode.ADDRESS_NOT_LOCATED));
  var input=new CarrierValues.CoverageInput("12 Test street",null,"Lagos","Lagos",null,"NG",null,null);
  assertThatThrownBy(()->service().coverage(proof("API-248"),input)).isInstanceOfSatisfying(Problem.Failure.class,e->assertThat(e.code).isEqualTo(ProblemCode.ADDRESS_NOT_LOCATED));
  verifyNoInteractions(provider);
 }
 @Test void expiredApprovalFailsClosedBeforeProviderHttp(){
  assertThatThrownBy(()->service(clock.instant()).coverage(proof("API-248"),pinned())).isInstanceOfSatisfying(Problem.Failure.class,e->assertThat(e.code).isEqualTo(ProblemCode.PROVIDER_UNAVAILABLE));
  verifyNoInteractions(provider);
 }
 @Test void quoteRouteProofCannotCallCoverage(){
  assertThatThrownBy(()->service().coverage(proof("API-182"),pinned())).isInstanceOf(RuntimeException.class);verifyNoInteractions(provider);
 }
 @Test void inputIsClosedAndCarriesNoRecipientIdentity(){
  var node=com.nigson.shared.events.EventCodec.JSON.readTree("{\"line1\":\"12 Test street\",\"city\":\"Lagos\",\"countryCode\":\"NG\",\"latitude\":6.5,\"longitude\":3.4}");
  assertThat(CarrierValues.coverageInput(node).latitude()).isEqualByComparingTo("6.5");
  var withPhone=com.nigson.shared.events.EventCodec.JSON.readTree("{\"line1\":\"12 Test street\",\"city\":\"Lagos\",\"countryCode\":\"NG\",\"phone\":\"+2348000000001\"}");
  assertThatThrownBy(()->CarrierValues.coverageInput(withPhone)).isInstanceOf(Problem.Failure.class);
  var oneCoordinate=com.nigson.shared.events.EventCodec.JSON.readTree("{\"line1\":\"12 Test street\",\"city\":\"Lagos\",\"countryCode\":\"NG\",\"latitude\":6.5}");
  assertThatThrownBy(()->CarrierValues.coverageInput(oneCoordinate)).isInstanceOf(Problem.Failure.class);
 }
}
