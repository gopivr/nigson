package com.nigson.integration.notification;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import com.nigson.integration.platform.EventHandler;
import com.nigson.shared.problem.*;

/**
 * ADR-038 intake: EVT-001 order.pending, EVT-002 order.paid and EVT-009 shipment.changed (SHIPPED only) each
 * create at most one owned order email intent per business key. No HTTP and no recipient data here.
 */
public final class OrderEmailIntake implements EventHandler {
 public static final List<String> EVENT_TYPES=List.of("order.pending.v1","order.paid.v1","shipment.changed.v1");
 private final String type;private final OrderEmailStore store;
 public OrderEmailIntake(String type,OrderEmailStore store){if(!EVENT_TYPES.contains(type))throw new IllegalArgumentException("ORDER_EMAIL_EVENT_INVALID");this.type=type;this.store=Objects.requireNonNull(store);}
 public String eventType(){return type;}
 public String handle(JdbcTemplate jdbc,JsonNode event){
  if(!type.equals(event.path("event_type").asString())||!"commerce".equals(event.path("producer").asString())||event.path("aggregate_version").asLong(-1)<0)throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
  var p=event.path("payload");if(!p.isObject())throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
  UUID id=ApiValues.uuid(event.path("event_id").asString()),correlation=ApiValues.uuid(event.path("correlation_id").asString()),aggregate=ApiValues.uuid(event.path("aggregate_id").asString());
  UUID order=ApiValues.uuid(p.path("order_id").asString());
  switch(type){
   case "order.pending.v1"->{if(!aggregate.equals(order))throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);store.enqueue(jdbc,OrderEmailValues.Kind.ORDER_RECEIVED,order,null,id,correlation);}
   case "order.paid.v1"->{if(!aggregate.equals(order))throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);store.enqueue(jdbc,OrderEmailValues.Kind.ORDER_PAID,order,null,id,correlation);}
   default->{
    UUID shipment=ApiValues.uuid(p.path("shipment_id").asString());if(!aggregate.equals(shipment)||!p.path("status").isString())throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
    // Only the dispatch transition announces a shipment; later or earlier states never create an email.
    if(!"SHIPPED".equals(p.path("status").asString()))return "IGNORED";
    store.enqueue(jdbc,OrderEmailValues.Kind.ORDER_SHIPPED,order,shipment,id,correlation);
   }
  }
  return "APPLIED";
 }
}
