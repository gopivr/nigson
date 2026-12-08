package com.nigson.acceptance.party;

import com.nigson.commerce.fulfillment.*;
import com.nigson.commerce.party.*;
import com.nigson.commerce.platform.*;
import com.nigson.commerce.pricing.PricingAuthority;
import com.nigson.commerce.security.ActorDelegation;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.ActorAssertion;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** API-249 storage: version-bound reuse, edit invalidation, NOT_LOCATED and outages. */
class AddressCoveragePersistenceTest {
 static final String ISSUER="https://identity.example.invalid/realms/test";static final String ACCOUNT="1".repeat(64);
 JdbcTemplate jdbc;PartyService parties;AddressCoverageService service;HttpCarrierCoverage client;UUID party,market;
 final Clock clock=Clock.fixed(Instant.parse("2026-12-05T10:00:00Z"),ZoneOffset.UTC);
 @BeforeEach void setup(){
  String url=System.getenv("NIGSON_TEST_JDBC_URL");Assumptions.assumeTrue(url!=null,"make party-check supplies isolated owner PostgreSQL");if(!url.matches("jdbc:postgresql://127.0.0.1:[0-9]+/nigson"))throw new IllegalArgumentException("LOCAL_TEST_DB_REQUIRED");
  var source=new DriverManagerDataSource(url+"?currentSchema=commerce","nigson_commerce_app","mock-commerce-runtime");jdbc=new JdbcTemplate(source);var manager=new DataSourceTransactionManager(source);var tx=new TransactionTemplate(manager);tx.setTimeout(3);
  var audit=new AuditWriter(jdbc,clock,new SimpleMeterRegistry());parties=new PartyService(new JdbcPartyRepository(jdbc,clock,3,audit),new PlatformStore(jdbc,manager,clock,new SimpleMeterRegistry()),tx,audit,clock);
  jdbc.update("INSERT INTO commerce.currency(id,created_by,updated_by,code,minor_unit) VALUES (?,'test','test','NGN',2) ON CONFLICT(code) DO NOTHING",UUID.randomUUID());
  market=UUID.randomUUID();jdbc.update("INSERT INTO commerce.market(id,created_by,updated_by,code,name,currency_code,enabled) VALUES (?,'test','test',?,'Synthetic coverage fixture','NGN',true)",market,"COVER_"+market.toString().replace("-","").substring(0,20));
  jdbc.update("INSERT INTO commerce.market_destination(id,created_by,updated_by,market_id,country_code,address_rules) VALUES (?,'test','test',?,'NG',?::jsonb)",UUID.randomUUID(),market,"{\"schemaVersion\":1,\"requiredFields\":[],\"postalPattern\":null,\"regionCodes\":[]}");
  String subject=UUID.randomUUID().toString();party=parties.provision(new PartyValues.VerifiedIdentity(ISSUER,subject,subject+"@example.invalid",true,"Synthetic party"));
  var authority=mock(PricingAuthority.class);var delegation=mock(ActorDelegation.class);when(delegation.issue(any(),any(),any())).thenReturn("mock-signed-assertion");
  var policy=new FulfillmentPolicy(true,"test","MOCK","synthetic-approval",clock.instant().plusSeconds(86400),null,Set.of(),clock,ACCOUNT);
  client=mock(HttpCarrierCoverage.class);service=new AddressCoverageService(jdbc,manager,authority,policy,client,delegation,clock,"MOCK");
 }
 @AfterEach void clean(){if(jdbc==null)return;jdbc.update("DELETE FROM commerce.address WHERE party_id=?",party);jdbc.update("DELETE FROM commerce.customer_profile WHERE party_id=?",party);jdbc.update("DELETE FROM commerce.party WHERE id=?",party);if(market!=null){jdbc.update("DELETE FROM commerce.market_destination WHERE market_id=?",market);jdbc.update("DELETE FROM commerce.market WHERE id=?",market);}}
 ActorAssertion.Actor actor(){String s=jdbc.queryForObject("SELECT identity_subject FROM commerce.party WHERE id=?",String.class,party);return new ActorAssertion.Actor(party,ISSUER,s,null,Set.of("CUSTOMER"),Set.of(),null);}
 PartyValues.Address address(){return parties.createAddress(actor(),EventCodec.JSON.readTree("{\"recipient\":\"Synthetic recipient\",\"phone\":\"+2348000000000\",\"line1\":\"Synthetic road\",\"city\":\"Lagos\",\"countryCode\":\"NG\",\"latitude\":6.5244,\"longitude\":3.3792,\"isDefault\":true}"),UUID.randomUUID().toString(),UUID.randomUUID());}

 @Test void resultIsReusedForTheSameVersionAndInvalidatedByAnEdit(){
  var a=address();when(client.check(any(),any(),any())).thenReturn(new HttpCarrierCoverage.Result("DELIVERABLE",clock.instant(),ACCOUNT));
  assertThat(service.check(actor(),"session",a.id(),UUID.randomUUID()).status()).isEqualTo("DELIVERABLE");
  assertThat(service.check(actor(),"session",a.id(),UUID.randomUUID()).status()).isEqualTo("DELIVERABLE");
  verify(client,times(1)).check(any(),any(),any());
  assertThat(jdbc.queryForObject("SELECT version FROM commerce.address WHERE id=?",Long.class,a.id())).isEqualTo(a.version());
  parties.patchAddress(actor(),a.id(),a.version(),EventCodec.JSON.readTree("{\"latitude\":9.0,\"longitude\":7.4}"),UUID.randomUUID().toString(),UUID.randomUUID());
  when(client.check(any(),any(),any())).thenReturn(new HttpCarrierCoverage.Result("NOT_SERVICEABLE",clock.instant(),ACCOUNT));
  assertThat(service.check(actor(),"session",a.id(),UUID.randomUUID()).status()).isEqualTo("NOT_SERVICEABLE");
  verify(client,times(2)).check(any(),any(),any());
 }
 @Test void unlocatedAddressIsStoredAndOutageIsNot(){
  var a=address();when(client.check(any(),any(),any())).thenThrow(new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE));
  assertThatThrownBy(()->service.check(actor(),"session",a.id(),UUID.randomUUID())).isInstanceOfSatisfying(Problem.Failure.class,f->assertThat(f.code).isEqualTo(ProblemCode.PROVIDER_UNAVAILABLE));
  assertThat(jdbc.queryForObject("SELECT coverage_status FROM commerce.address WHERE id=?",String.class,a.id())).isNull();
  reset(client);when(client.check(any(),any(),any())).thenThrow(new Problem.Failure(ProblemCode.ADDRESS_NOT_LOCATED));
  assertThat(service.check(actor(),"session",a.id(),UUID.randomUUID()).status()).isEqualTo("NOT_LOCATED");
  assertThat(jdbc.queryForObject("SELECT coverage_status FROM commerce.address WHERE id=?",String.class,a.id())).isEqualTo("NOT_LOCATED");
 }
 @Test void anotherPartysAddressIsNotFound(){
  var a=address();var stranger=new ActorAssertion.Actor(UUID.randomUUID(),ISSUER,"stranger",null,Set.of("CUSTOMER"),Set.of(),null);
  assertThatThrownBy(()->service.check(stranger,"session",a.id(),UUID.randomUUID())).hasMessage("NOT_FOUND");verifyNoInteractions(client);
 }
}
