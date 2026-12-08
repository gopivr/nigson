package com.nigson.commerce.session;
import com.nigson.commerce.platform.*;
import com.nigson.commerce.security.*;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.ActorAssertion;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** ADR-037 against the migrated commerce schema: admission budget, guest party/session, contact and role isolation. */
class GuestCheckoutPersistenceTest {
 JdbcTemplate jdbc;TransactionTemplate tx;JdbcSessionTrust store;GuestCheckoutService guests;CommerceAuthority authority;Clock clock=Clock.systemUTC();String source;
 @BeforeEach void setup(){
  String url=System.getenv("NIGSON_TEST_JDBC_URL");Assumptions.assumeTrue(url!=null,"make security-check supplies isolated PostgreSQL");if(!url.matches("jdbc:postgresql://127.0.0.1:[0-9]+/nigson"))throw new IllegalArgumentException("LOCAL_TEST_DB_REQUIRED");
  var ds=new DriverManagerDataSource(url+"?currentSchema=commerce","nigson_commerce_app","mock-commerce-runtime");jdbc=new JdbcTemplate(ds);var manager=new DataSourceTransactionManager(ds);tx=new TransactionTemplate(manager);
  byte[] key=new byte[32];new java.security.SecureRandom().nextBytes(key);var metrics=new SimpleMeterRegistry();var audit=new AuditWriter(jdbc,clock,metrics);
  store=new JdbcSessionTrust(jdbc,tx,new SessionCodec("v1",Map.of("v1",key)),clock,Set.of("/account"),audit);
  guests=new GuestCheckoutService(jdbc,tx,store,audit,new PlatformStore(jdbc,manager,clock,metrics),clock);authority=new CommerceAuthority(jdbc,clock,5);
  source=HexFormat.of().formatHex(java.security.SecureRandom.getSeed(32));
 }
 @Test void guestSessionIsATokenlessCustomerOfItsOwnGuestParty(){
  String id=guests.start(source);var record=store.read(id,true);
  assertThat(record.guest()).isTrue();
  var actor=authority.resolve(record,null,Set.of());
  assertThat(actor.identityIssuer()).isEqualTo(ActorAssertion.GUEST_ISSUER);assertThat(actor.roles()).containsExactly("CUSTOMER");
  assertThat(jdbc.queryForObject("SELECT email FROM commerce.party WHERE id=?",String.class,actor.party())).isEmpty();
  var profile=guests.contact(actor,new GuestCheckoutService.Contact("Ada Obi","ada@synthetic.invalid"),UUID.randomUUID().toString(),UUID.randomUUID());
  assertThat(profile.displayName()).isEqualTo("Ada Obi");assertThat(profile.email()).isEqualTo("ada@synthetic.invalid");assertThat(profile.emailVerified()).isFalse();
  // A same-key replay returns the stored result; a changed body under that key is refused.
  String key=UUID.randomUUID().toString();guests.contact(actor,new GuestCheckoutService.Contact("Ada Obi","ada@synthetic.invalid"),key,UUID.randomUUID());
  assertThatThrownBy(()->guests.contact(actor,new GuestCheckoutService.Contact("Someone Else","x@synthetic.invalid"),key,UUID.randomUUID())).isInstanceOf(Problem.Failure.class);
  store.logout(id);assertThatThrownBy(()->store.read(id,false)).hasMessage("ACTOR_TRUST_REJECTED");
 }
 @Test void accountPartiesCannotUseTheGuestContactRoute(){
  var account=new ActorAssertion.Actor(UUID.randomUUID(),"https://identity.synthetic.test/realms/nigson","subject",null,Set.of("CUSTOMER"),Set.of(),null);
  assertThatThrownBy(()->guests.contact(account,new GuestCheckoutService.Contact("Ada Obi","ada@synthetic.invalid"),UUID.randomUUID().toString(),UUID.randomUUID())).isInstanceOfSatisfying(Problem.Failure.class,f->assertThat(f.code).isEqualTo(ProblemCode.ACCESS_DENIED));
 }
 @Test void admissionBudgetIsSharedPerSourceAndPrunedAfterAnHour(){
  for(int i=0;i<GuestCheckoutService.PER_SOURCE_PER_HOUR;i++)guests.start(source);
  assertThatThrownBy(()->guests.start(source)).isInstanceOfSatisfying(Problem.Failure.class,f->assertThat(f.code).isEqualTo(ProblemCode.RATE_LIMITED));
  jdbc.update("UPDATE commerce.guest_admission SET admitted_at=admitted_at-interval '61 minutes' WHERE remote_hash=?",source);
  assertThat(guests.start(source)).isNotBlank();
  assertThat(jdbc.queryForObject("SELECT count(*) FROM commerce.guest_admission WHERE remote_hash=?",Integer.class,source)).isEqualTo(1);
 }
}
