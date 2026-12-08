package com.nigson.integration.notification;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import tools.jackson.databind.node.ObjectNode;
import com.nigson.integration.platform.*;
import com.nigson.shared.events.EventCodec;
import static org.assertj.core.api.Assertions.*;

/** ADR-038 against migrated integration schema: inbox dedup, business keys, fences and UNKNOWN recovery. */
class OrderEmailPersistenceTest {
 JdbcTemplate jdbc;PlatformStore platform;OrderEmailStore store;String consumer="order-email-test-"+UUID.randomUUID();
 @BeforeEach void setup(){
  String url=System.getenv("NIGSON_TEST_JDBC_URL");Assumptions.assumeTrue(url!=null,"native integration-owned PostgreSQL required");if(!url.matches("jdbc:postgresql://127.0.0.1:[0-9]+/nigson"))throw new IllegalArgumentException("LOCAL_DB_REQUIRED");
  jdbc=new JdbcTemplate(new DriverManagerDataSource(url+"?currentSchema=integration","nigson_integration_app","mock-integration-runtime"));var manager=new DataSourceTransactionManager(jdbc.getDataSource());var metrics=new SimpleMeterRegistry();
  platform=new PlatformStore(jdbc,manager,Clock.systemUTC(),metrics);store=new OrderEmailStore(jdbc,manager,new AuditWriter(jdbc,Clock.systemUTC(),metrics),Clock.systemUTC(),metrics);
 }
 ObjectNode event(String type,UUID aggregate,Map<String,Object> payload){var e=EventCodec.JSON.createObjectNode();e.put("event_id",EventCodec.uuid7(Instant.now()).toString()).put("event_type",type).put("schema_version",1).put("producer","commerce").put("occurred_at",Instant.now().toString()).put("aggregate_id",aggregate.toString()).put("aggregate_version",1).putNull("organization_id").put("correlation_id",UUID.randomUUID().toString()).putNull("traceparent");e.set("payload",EventCodec.JSON.valueToTree(payload));return e;}
 boolean consume(OrderEmailIntake intake,ObjectNode event){return platform.consume(consumer,EventCodec.JSON.writeValueAsString(event),1,intake::handle);}
 int rows(String key){return jdbc.queryForObject("SELECT count(*) FROM integration.order_email WHERE business_key=?",Integer.class,key);}

 @Test void replayedAndSemanticallyDuplicateEventsCreateOneIntent(){
  UUID order=UUID.randomUUID();var intake=new OrderEmailIntake("order.paid.v1",store);
  var paid=event("order.paid.v1",order,Map.of("order_id",order.toString(),"party_id",UUID.randomUUID().toString(),"organization_id",UUID.randomUUID().toString(),"currency","NGN","total","100.00","payment_transaction_id",UUID.randomUUID().toString()));
  paid.putNull("organization_id");((ObjectNode)paid.path("payload")).putNull("organization_id");
  assertThat(consume(intake,paid)).isTrue();assertThat(consume(intake,paid)).isFalse();
  var again=paid.deepCopy().put("event_id",EventCodec.uuid7(Instant.now()).toString());assertThat(consume(intake,again)).isTrue();
  assertThat(rows("order-email:ORDER_PAID:"+order)).isEqualTo(1);
 }
 @Test void onlyTheShippedTransitionCreatesAShippingIntent(){
  UUID order=UUID.randomUUID(),shipment=UUID.randomUUID();var intake=new OrderEmailIntake("shipment.changed.v1",store);
  for(String status:List.of("READY","DELIVERED"))consume(intake,event("shipment.changed.v1",shipment,Map.of("shipment_id",shipment.toString(),"order_id",order.toString(),"status",status,"occurred_at",Instant.now().toString())));
  assertThat(rows("order-email:ORDER_SHIPPED:"+shipment)).isZero();
  consume(intake,event("shipment.changed.v1",shipment,Map.of("shipment_id",shipment.toString(),"order_id",order.toString(),"status","SHIPPED","occurred_at",Instant.now().toString())));
  assertThat(rows("order-email:ORDER_SHIPPED:"+shipment)).isEqualTo(1);
 }
 @Test void expiredSubmittingBecomesUnknownAndIsNeverClaimedAgain(){
  UUID order=UUID.randomUUID();var intake=new OrderEmailIntake("order.pending.v1",store);
  consume(intake,event("order.pending.v1",order,Map.of("order_id",order.toString(),"party_id",UUID.randomUUID().toString(),"market_code","NG")));
  OrderEmailStore.Claim claim=null;for(int i=0;i<50&&claim==null;i++){var c=store.claim().orElseThrow();if(c.order().equals(order))claim=c;else store.defer(c,"TEST_SKIP",Duration.ofMinutes(5));}
  assertThat(claim).isNotNull();assertThat(store.submitting(claim,"no-reply@nigson.com")).isPresent();
  assertThat(store.submitting(claim,"no-reply@nigson.com")).isEmpty();
  jdbc.update("UPDATE integration.order_email SET lease_until=now()-interval '1 second' WHERE id=?",claim.id());
  store.claim();
  assertThat(jdbc.queryForObject("SELECT stage FROM integration.order_email WHERE id=?",String.class,claim.id())).isEqualTo("UNKNOWN");
  assertThat(store.accepted(claim,claim.version()+1,"late-id")).isFalse();
  assertThat(store.reportable(100)).extracting(OrderEmailStore.Report::id).contains(claim.id());
 }
}
