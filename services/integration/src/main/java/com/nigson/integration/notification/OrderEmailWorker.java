package com.nigson.integration.notification;

import java.time.*;
import java.util.*;
import org.slf4j.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import com.nigson.shared.problem.*;

/**
 * ADR-038 worker: lease, read current Commerce context outside SQL, decide, persist SUBMITTING, one unlocked
 * SES call, persist the outcome, then record it with Commerce API-133. UNKNOWN is never resent.
 */
public final class OrderEmailWorker {
 private static final Logger LOG=LoggerFactory.getLogger(OrderEmailWorker.class);
 static final int MAX_ATTEMPTS=12;static final Duration TRACKING_WAIT=Duration.ofMinutes(30);
 private final OrderEmailStore store;private final OrderEmailCommerceClient commerce;private final OrderEmailTemplates templates;private final TransactionalEmail email;private final Clock clock;
 public OrderEmailWorker(OrderEmailStore store,OrderEmailCommerceClient commerce,OrderEmailTemplates templates,TransactionalEmail email,Clock clock){this.store=Objects.requireNonNull(store);this.commerce=Objects.requireNonNull(commerce);this.templates=Objects.requireNonNull(templates);this.email=Objects.requireNonNull(email);this.clock=Objects.requireNonNull(clock);}

 @Scheduled(fixedDelayString="${NIGSON_ORDER_EMAIL_WORKER_DELAY_MS:15000}")
 public void scheduled(){
  long deadline=System.nanoTime()+Duration.ofSeconds(20).toNanos();
  try{for(int i=0;i<10&&System.nanoTime()<deadline;i++)if(poll()==0)break;}catch(RuntimeException unavailable){LOG.warn("ORDER_EMAIL_DURABLE_RECOVERY_REQUIRED");}
  try{report(25);}catch(RuntimeException unavailable){LOG.warn("ORDER_EMAIL_REPORT_DEFERRED");}
 }

 public int poll(){outside();var claim=store.claim();if(claim.isEmpty())return 0;process(claim.get());return 1;}

 void process(OrderEmailStore.Claim claim){
  outside();OrderEmailValues.Context context;
  try{context=commerce.context(claim.order(),claim.correlation());}
  catch(Problem.Failure failure){
   if(failure.code==ProblemCode.NOT_FOUND){close(claim,"SUPPRESSED","RECIPIENT_INELIGIBLE");return;}
   if(failure.code==ProblemCode.NOTIFICATION_RULE_VIOLATION||failure.code==ProblemCode.VALIDATION_ERROR){close(claim,"FAILED","CONTEXT_INVALID");return;}
   retry(claim,"CONTEXT_UNAVAILABLE");return;
  }
  String tracking=null;
  switch(claim.kind()){
   case ORDER_RECEIVED->{if(!context.paymentMethod().equals("CASH_ON_DELIVERY")){close(claim,"SUPPRESSED","NOT_APPLICABLE");return;}if(context.status().equals("CANCELLED")){close(claim,"SUPPRESSED","ORDER_CANCELLED");return;}}
   case ORDER_PAID->{if(!context.paymentMethod().equals("ONLINE")){close(claim,"SUPPRESSED","NOT_APPLICABLE");return;}if(context.status().equals("CANCELLED")){close(claim,"SUPPRESSED","ORDER_CANCELLED");return;}}
   case ORDER_SHIPPED->{
    var shipment=context.shipment(claim.shipment());
    if(shipment.isEmpty()||!Set.of("SHIPPED","DELIVERED").contains(shipment.get().status())||context.status().equals("CANCELLED")){close(claim,"SUPPRESSED","SHIPMENT_NOT_DISPATCHED");return;}
    tracking=shipment.get().trackingUrl();
    // The carrier may publish its tracking link shortly after dispatch; wait a bounded time for it.
    if(tracking==null&&shipment.get().status().equals("SHIPPED")&&claim.createdAt().plus(TRACKING_WAIT).isAfter(clock.instant())){store.defer(claim,"TRACKING_PENDING",Duration.ofMinutes(5));return;}
   }
  }
  OrderEmailValues.Message message;
  try{message=templates.render(claim.kind(),context,tracking);}catch(RuntimeException invalid){close(claim,"FAILED","RENDER_FAILED");return;}
  var version=store.submitting(claim,email.sender());if(version.isEmpty())return;
  try{
   String id=email.send(context.email(),message);
   if(!store.accepted(claim,version.getAsLong(),id))LOG.warn("ORDER_EMAIL_FENCE_LOST_AFTER_ACCEPTANCE");
   else LOG.info("ORDER_EMAIL_SENT kind={} job={}",claim.kind(),claim.id());
  }catch(TransactionalEmail.NotAccepted refused){
   if(refused.retryable&&claim.attempt()<MAX_ATTEMPTS)store.notAccepted(claim,version.getAsLong(),refused.code,backoff(claim.attempt()));
   else{store.rejected(claim,version.getAsLong(),refused.code);LOG.warn("ORDER_EMAIL_FAILED kind={} job={} code={}",claim.kind(),claim.id(),refused.code);}
  }catch(RuntimeException uncertain){
   if(!store.unknown(claim,version.getAsLong()))LOG.warn("ORDER_EMAIL_UNKNOWN_LEASE_RECOVERY_REQUIRED");
   else LOG.warn("ORDER_EMAIL_UNKNOWN kind={} job={}",claim.kind(),claim.id());
  }
 }

 public int report(int limit){outside();int done=0;for(var r:store.reportable(limit)){boolean ok=commerce.report(r.id(),r.order(),r.stage(),r.stage().equals("SENT")?r.providerMessageId():null);store.reported(r,ok);if(ok)done++;}return done;}

 /** Operators see why an email did not go out; ids and codes only, never recipient or content. */
 private void close(OrderEmailStore.Claim claim,String stage,String code){if(store.close(claim,stage,code)){if(stage.equals("FAILED"))LOG.warn("ORDER_EMAIL_FAILED kind={} job={} code={}",claim.kind(),claim.id(),code);else LOG.info("ORDER_EMAIL_SUPPRESSED kind={} job={} code={}",claim.kind(),claim.id(),code);}}
 private void retry(OrderEmailStore.Claim claim,String code){if(claim.attempt()>=MAX_ATTEMPTS)close(claim,"FAILED",code);else store.defer(claim,code,backoff(claim.attempt()));}
 static Duration backoff(int attempt){return Duration.ofSeconds(Math.min(1800L,30L<<Math.min(Math.max(attempt-1,0),6)));}
 private static void outside(){if(TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("PROVIDER_CALL_INSIDE_TRANSACTION");}
}
