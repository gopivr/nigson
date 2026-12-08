package com.nigson.integration.notification;

import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.nigson.integration.platform.AuditWriter;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;

/**
 * Owned ADR-038 order email state. Every transition is a short fenced transaction with its audit record;
 * provider HTTP happens only between {@link #submitting} and {@link #accepted}/{@link #unknown}.
 */
public class OrderEmailStore {
 public record Claim(UUID id,long version,OrderEmailValues.Kind kind,UUID order,UUID shipment,UUID correlation,int attempt,Instant createdAt){@Override public String toString(){return "OrderEmailClaim[protected]";}}
 public record Report(UUID id,UUID order,String stage,String providerMessageId){}
 static final Duration CLAIM_LEASE=Duration.ofSeconds(60),SUBMIT_LEASE=Duration.ofSeconds(60);
 private final JdbcTemplate jdbc;private final TransactionTemplate tx;private final AuditWriter audit;private final Clock clock;private final io.micrometer.core.instrument.MeterRegistry metrics;
 public OrderEmailStore(JdbcTemplate jdbc,PlatformTransactionManager manager,AuditWriter audit,Clock clock,io.micrometer.core.instrument.MeterRegistry metrics){this.jdbc=jdbc;this.audit=audit;this.clock=clock;this.metrics=Objects.requireNonNull(metrics);tx=new TransactionTemplate(manager);tx.setTimeout(5);}

 /** Called inside the event inbox transaction. A replayed event or business key creates nothing new. */
 public boolean enqueue(JdbcTemplate local,OrderEmailValues.Kind kind,UUID order,UUID shipment,UUID event,UUID correlation){
  if(!TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("LOCAL_TRANSACTION_REQUIRED");
  UUID resource=kind==OrderEmailValues.Kind.ORDER_SHIPPED?shipment:order;if(resource==null)throw ApiValues.invalid();
  Instant now=clock.instant();UUID id=EventCodec.uuid7(now);
  int inserted=local.update("INSERT INTO integration.order_email(id,created_by,updated_by,kind,business_key,order_id,shipment_id,source_event_id,correlation_id,next_attempt_at) VALUES (?,'integration-order-email','integration-order-email',?,?,?,?,?,?,?) ON CONFLICT (business_key) DO NOTHING",id,kind.name(),"order-email:"+kind.name()+":"+resource,order,shipment,event,correlation,Timestamp.from(now));
  if(inserted==1)audit.append("integration-order-email",AuditValues.ActorKind.SYSTEM,AuditValues.Action.NOTIFICATION_DELIVERY,AuditValues.Resource.NOTIFICATION,id,correlation,AuditValues.Reason.RECONCILIATION,null,Map.of("kind",kind.name(),"stage","PENDING"),null);
  return inserted==1;
 }

 /** Stale SUBMITTING rows become UNKNOWN (never resent); then one due PENDING row is leased. */
 public Optional<Claim> claim(){
  return tx.execute(status->{
   jdbc.execute("SET LOCAL lock_timeout='350ms'");jdbc.execute("SET LOCAL statement_timeout='2s'");Timestamp now=now();
   for(UUID id:jdbc.query("SELECT id FROM integration.order_email WHERE stage='SUBMITTING' AND lease_until<=? ORDER BY lease_until,id FOR UPDATE SKIP LOCKED LIMIT 10",(r,n)->r.getObject(1,UUID.class),now)){
    jdbc.update("UPDATE integration.order_email SET stage='UNKNOWN',lease_until=NULL,error_code='PROVIDER_OUTCOME_UNKNOWN',next_report_at=?,version=version+1,updated_at=?,updated_by='integration-order-email' WHERE id=?",now,now,id);
    transition(id,"SUBMITTING","UNKNOWN",UUID.randomUUID());
   }
   var rows=jdbc.query("SELECT id,kind,order_id,shipment_id,correlation_id,attempt_count,created_at FROM integration.order_email WHERE stage='PENDING' AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<=?) ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1",(r,n)->new Object[]{r.getObject(1,UUID.class),r.getString(2),r.getObject(3,UUID.class),r.getObject(4,UUID.class),r.getObject(5,UUID.class),r.getInt(6),r.getTimestamp(7).toInstant()},now,now);
   if(rows.isEmpty())return Optional.<Claim>empty();var row=rows.getFirst();
   jdbc.update("UPDATE integration.order_email SET lease_until=?,attempt_count=attempt_count+1,version=version+1,updated_at=?,updated_by='integration-order-email' WHERE id=?",Timestamp.from(clock.instant().plus(CLAIM_LEASE)),now,row[0]);
   long version=jdbc.queryForObject("SELECT version FROM integration.order_email WHERE id=?",Long.class,row[0]);
   return Optional.of(new Claim((UUID)row[0],version,OrderEmailValues.Kind.valueOf((String)row[1]),(UUID)row[2],(UUID)row[3],(UUID)row[4],(Integer)row[5]+1,(Instant)row[6]));
  });
 }

 /** Durable checkpoint before the single unlocked provider call. False means the claim lost its fence. */
 public OptionalLong submitting(Claim claim,String sender){
  return tx.execute(status->{Timestamp now=now();
   int changed=jdbc.update("UPDATE integration.order_email SET stage='SUBMITTING',submitted_at=?,sender=?,template_revision=?,lease_until=?,error_code=NULL,version=version+1,updated_at=?,updated_by='integration-order-email' WHERE id=? AND version=? AND stage='PENDING'",now,sender,OrderEmailValues.TEMPLATE_REVISION,Timestamp.from(clock.instant().plus(SUBMIT_LEASE)),now,claim.id(),claim.version());
   if(changed!=1)return OptionalLong.empty();transition(claim.id(),"PENDING","SUBMITTING",claim.correlation());return OptionalLong.of(claim.version()+1);
  });
 }
 public boolean accepted(Claim claim,long version,String messageId){return settle(claim,version,"SUBMITTING","SENT",null,messageId);}
 public boolean unknown(Claim claim,long version){return settle(claim,version,"SUBMITTING","UNKNOWN","PROVIDER_OUTCOME_UNKNOWN",null);}
 /** The provider definitively refused a SUBMITTING request: terminal failure. */
 public boolean rejected(Claim claim,long version,String code){return settle(claim,version,"SUBMITTING","FAILED",code,null);}
 /** The provider definitively did not accept: return to PENDING with backoff (no duplicate is possible). */
 public boolean notAccepted(Claim claim,long version,String code,Duration delay){
  return tx.execute(status->{Timestamp now=now();int changed=jdbc.update("UPDATE integration.order_email SET stage='PENDING',submitted_at=NULL,lease_until=NULL,error_code=?,next_attempt_at=?,version=version+1,updated_at=?,updated_by='integration-order-email' WHERE id=? AND version=? AND stage='SUBMITTING'",code,Timestamp.from(clock.instant().plus(delay)),now,claim.id(),version);if(changed==1)transition(claim.id(),"SUBMITTING","PENDING",claim.correlation());return changed==1;});
 }
 /** Before any provider call: defer a leased PENDING row. */
 public boolean defer(Claim claim,String code,Duration delay){
  return tx.execute(status->{Timestamp now=now();return jdbc.update("UPDATE integration.order_email SET lease_until=NULL,error_code=?,next_attempt_at=?,version=version+1,updated_at=?,updated_by='integration-order-email' WHERE id=? AND version=? AND stage='PENDING'",code,Timestamp.from(clock.instant().plus(delay)),now,claim.id(),claim.version())==1;});
 }
 /** Before any provider call: close a leased PENDING row as SUPPRESSED or FAILED. */
 public boolean close(Claim claim,String stage,String code){if(!Set.of("SUPPRESSED","FAILED").contains(stage))throw ApiValues.invalid();return settle(claim,claim.version(),"PENDING",stage,code,null);}

 public List<Report> reportable(int limit){
  return tx.execute(status->{Timestamp now=now();
   var rows=jdbc.query("SELECT id,order_id,stage,provider_message_id FROM integration.order_email WHERE stage IN ('SENT','UNKNOWN','SUPPRESSED','FAILED') AND reported_stage IS DISTINCT FROM stage AND coalesce(next_report_at,created_at)<=? ORDER BY next_report_at NULLS FIRST,id FOR UPDATE SKIP LOCKED LIMIT ?",(r,n)->new Report(r.getObject(1,UUID.class),r.getObject(2,UUID.class),r.getString(3),r.getString(4)),now,limit);
   for(var r:rows)jdbc.update("UPDATE integration.order_email SET next_report_at=? WHERE id=?",Timestamp.from(clock.instant().plusSeconds(60)),r.id());
   return rows;
  });
 }
 public void reported(Report report,boolean acknowledged){
  tx.executeWithoutResult(status->{if(acknowledged)jdbc.update("UPDATE integration.order_email SET reported_stage=?,updated_at=? WHERE id=? AND stage=?",report.stage(),now(),report.id(),report.stage());
   else jdbc.update("UPDATE integration.order_email SET report_attempts=report_attempts+1,next_report_at=?+least(interval '1 hour',interval '1 minute'*power(2,least(report_attempts,10))) WHERE id=?",now(),report.id());});
 }

 private boolean settle(Claim claim,long version,String from,String to,String code,String messageId){
  return tx.execute(status->{Timestamp now=now();
   int changed=jdbc.update("UPDATE integration.order_email SET stage=?,lease_until=NULL,error_code=?,provider_message_id=coalesce(?,provider_message_id),next_report_at=?,version=version+1,updated_at=?,updated_by='integration-order-email' WHERE id=? AND version=? AND stage=?",to,code,messageId,now,now,claim.id(),version,from);
   if(changed==1)transition(claim.id(),from,to,claim.correlation());return changed==1;
  });
 }
 private void transition(UUID id,String from,String to,UUID correlation){
  audit.append("integration-order-email",AuditValues.ActorKind.SYSTEM,AuditValues.Action.NOTIFICATION_DELIVERY,AuditValues.Resource.NOTIFICATION,id,correlation,to.equals("SENT")?AuditValues.Reason.VERIFIED_PROVIDER:AuditValues.Reason.RECONCILIATION,Map.of("stage",from),Map.of("stage",to),null);
  TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization(){public void afterCommit(){metrics.counter("nigson.order.emails","stage",to).increment();}});
 }
 private Timestamp now(){return Timestamp.from(clock.instant());}
}
