package com.nigson.integration.notification;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import com.nigson.shared.problem.*;
import static org.assertj.core.api.Assertions.*;

/** ADR-038 state machine with a stateful in-memory owner store and stateful provider simulator (test profile only). */
class OrderEmailWorkerTest {
 static final class Row {OrderEmailValues.Kind kind;UUID order,shipment;String stage="PENDING";long version;int attempts;Instant next=Instant.EPOCH,created;String code,messageId,reported;}
 final Instant start=Instant.parse("2026-12-08T10:00:00Z");final MutableClock clock=new MutableClock(start);
 static final class MutableClock extends Clock{Instant now;MutableClock(Instant now){this.now=now;}public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return now;}}

 final Map<UUID,Row> rows=new LinkedHashMap<>();
 final class Store extends OrderEmailStore {
  Store(){super(null,null,null,clock,new SimpleMeterRegistry());}
  UUID add(OrderEmailValues.Kind kind,UUID order,UUID shipment){var r=new Row();r.kind=kind;r.order=order;r.shipment=shipment;r.created=clock.instant();UUID id=UUID.randomUUID();rows.put(id,r);return id;}
  @Override public Optional<Claim> claim(){for(var e:rows.entrySet()){var r=e.getValue();if(r.stage.equals("PENDING")&&!r.next.isAfter(clock.instant())){r.attempts++;r.version++;return Optional.of(new Claim(e.getKey(),r.version,r.kind,r.order,r.shipment,UUID.randomUUID(),r.attempts,r.created));}}return Optional.empty();}
  @Override public OptionalLong submitting(Claim c,String sender){var r=rows.get(c.id());if(r.version!=c.version()||!r.stage.equals("PENDING"))return OptionalLong.empty();r.stage="SUBMITTING";return OptionalLong.of(++r.version);}
  boolean move(Claim c,long v,String from,String to,String code,String id){var r=rows.get(c.id());if(r.version!=v||!r.stage.equals(from))return false;r.stage=to;r.code=code;if(id!=null)r.messageId=id;r.version++;return true;}
  @Override public boolean accepted(Claim c,long v,String id){return move(c,v,"SUBMITTING","SENT",null,id);}
  @Override public boolean unknown(Claim c,long v){return move(c,v,"SUBMITTING","UNKNOWN","PROVIDER_OUTCOME_UNKNOWN",null);}
  @Override public boolean rejected(Claim c,long v,String code){return move(c,v,"SUBMITTING","FAILED",code,null);}
  @Override public boolean notAccepted(Claim c,long v,String code,Duration d){if(!move(c,v,"SUBMITTING","PENDING",code,null))return false;rows.get(c.id()).next=clock.instant().plus(d);return true;}
  @Override public boolean defer(Claim c,String code,Duration d){var r=rows.get(c.id());if(r.version!=c.version())return false;r.code=code;r.next=clock.instant().plus(d);r.version++;return true;}
  @Override public boolean close(Claim c,String stage,String code){return move(c,c.version(),"PENDING",stage,code,null);}
  @Override public List<Report> reportable(int limit){var out=new ArrayList<Report>();rows.forEach((id,r)->{if(Set.of("SENT","UNKNOWN","SUPPRESSED","FAILED").contains(r.stage)&&!r.stage.equals(r.reported))out.add(new Report(id,r.order,r.stage,r.messageId));});return out;}
  @Override public void reported(Report report,boolean ok){if(ok)rows.get(report.id()).reported=report.stage();}
 }
 final Map<UUID,OrderEmailValues.Context> contexts=new HashMap<>();final List<String> reports=new ArrayList<>();ProblemCode contextFailure;
 final class Commerce extends OrderEmailCommerceClient {
  Commerce(){super("test","http://127.0.0.1:1",r->"token");}
  @Override public OrderEmailValues.Context context(UUID order,UUID correlation){if(contextFailure!=null)throw new Problem.Failure(contextFailure);return contexts.get(order);}
  @Override public boolean report(UUID job,UUID order,String state,String ref){reports.add(state+":"+(ref==null?"-":ref));return true;}
 }
 /** Stateful SES simulator: counts accepted messages and can be told to fail. */
 final class Ses implements TransactionalEmail {
  final List<String> accepted=new ArrayList<>();RuntimeException next;int calls;
  public String sender(){return "no-reply@nigson.com";}
  public String send(String to,OrderEmailValues.Message m){calls++;if(next!=null){var f=next;next=null;throw f;}accepted.add(to+"|"+m.subject());return "0100019a-sim-"+calls;}
 }
 final Store store=new Store();final Ses ses=new Ses();
 final OrderEmailWorker worker=new OrderEmailWorker(store,new Commerce(),new OrderEmailTemplates("https://nigson.com"),ses,clock);

 OrderEmailValues.Context ctx(String method,String payment,boolean guest,String tracking,String shipmentStatus){return OrderEmailTemplatesTest.context(method,payment,guest,tracking,shipmentStatus);}
 UUID order=OrderEmailTemplatesTest.ORDER,shipment=OrderEmailTemplatesTest.SHIPMENT;

 @Test void cashOnDeliveryOrderGetsOneReceiptAndOnlineOrderWaitsForPayment(){
  contexts.put(order,ctx("CASH_ON_DELIVERY","UNPAID",true,null,null));
  UUID received=store.add(OrderEmailValues.Kind.ORDER_RECEIVED,order,null);UUID paid=store.add(OrderEmailValues.Kind.ORDER_PAID,order,null);
  while(worker.poll()>0){}
  assertThat(rows.get(received).stage).isEqualTo("SENT");assertThat(rows.get(paid).stage).isEqualTo("SUPPRESSED");assertThat(rows.get(paid).code).isEqualTo("NOT_APPLICABLE");
  assertThat(ses.accepted).containsExactly("ada@synthetic.invalid|We've received your order NIG_0192f0a000007000800000000000abcd");
  assertThat(worker.report(10)).isEqualTo(2);assertThat(reports).contains("SENT:0100019a-sim-1","SUPPRESSED:-");assertThat(worker.report(10)).isZero();
 }
 @Test void uncertainAcceptanceIsUnknownAndNeverResent(){
  contexts.put(order,ctx("ONLINE","PAID",false,null,null));UUID id=store.add(OrderEmailValues.Kind.ORDER_PAID,order,null);
  ses.next=new TransactionalEmail.Uncertain();assertThat(worker.poll()).isEqualTo(1);
  assertThat(rows.get(id).stage).isEqualTo("UNKNOWN");clock.now=clock.now.plus(Duration.ofDays(1));assertThat(worker.poll()).isZero();assertThat(ses.calls).isEqualTo(1);assertThat(ses.accepted).isEmpty();
 }
 @Test void definiteNonAcceptanceRetriesWithBackoffAndPermanentRejectionFails(){
  contexts.put(order,ctx("ONLINE","PAID",false,null,null));UUID id=store.add(OrderEmailValues.Kind.ORDER_PAID,order,null);
  ses.next=new TransactionalEmail.NotAccepted("EMAIL_THROTTLED",true);worker.poll();assertThat(rows.get(id).stage).isEqualTo("PENDING");assertThat(worker.poll()).isZero();
  clock.now=clock.now.plusSeconds(31);worker.poll();assertThat(rows.get(id).stage).isEqualTo("SENT");assertThat(ses.accepted).hasSize(1);
  UUID other=store.add(OrderEmailValues.Kind.ORDER_PAID,order,null);ses.next=new TransactionalEmail.NotAccepted("EMAIL_REJECTED",false);worker.poll();assertThat(rows.get(other).stage).isEqualTo("FAILED");assertThat(rows.get(other).code).isEqualTo("EMAIL_REJECTED");
 }
 @Test void ineligibleRecipientIsSuppressedAndUnavailableCommerceIsBoundedRetry(){
  UUID id=store.add(OrderEmailValues.Kind.ORDER_PAID,order,null);contextFailure=ProblemCode.NOT_FOUND;worker.poll();assertThat(rows.get(id).stage).isEqualTo("SUPPRESSED");
  UUID retry=store.add(OrderEmailValues.Kind.ORDER_PAID,order,null);contextFailure=ProblemCode.PROVIDER_UNAVAILABLE;
  for(int i=0;i<OrderEmailWorker.MAX_ATTEMPTS;i++){clock.now=clock.now.plus(Duration.ofHours(1));worker.poll();}
  assertThat(rows.get(retry).stage).isEqualTo("FAILED");assertThat(rows.get(retry).attempts).isEqualTo(OrderEmailWorker.MAX_ATTEMPTS);assertThat(ses.calls).isZero();
 }
 @Test void shippedEmailWaitsBrieflyForTheTrackingLinkThenSendsIt(){
  contexts.put(order,ctx("ONLINE","PAID",false,null,"SHIPPED"));UUID id=store.add(OrderEmailValues.Kind.ORDER_SHIPPED,order,shipment);
  worker.poll();assertThat(rows.get(id).stage).isEqualTo("PENDING");assertThat(rows.get(id).code).isEqualTo("TRACKING_PENDING");assertThat(ses.calls).isZero();
  contexts.put(order,ctx("ONLINE","PAID",false,"https://tracking.synthetic.invalid/t/1","SHIPPED"));clock.now=clock.now.plus(Duration.ofMinutes(5));worker.poll();
  assertThat(rows.get(id).stage).isEqualTo("SENT");assertThat(ses.accepted).containsExactly("ada@synthetic.invalid|Your Nigson order NIG_0192f0a000007000800000000000abcd is on its way");
 }
 @Test void shippedEmailWithoutTrackingAfterTheWaitStillGoesOutAndUnknownShipmentIsSuppressed(){
  contexts.put(order,ctx("ONLINE","PAID",false,null,"SHIPPED"));UUID id=store.add(OrderEmailValues.Kind.ORDER_SHIPPED,order,shipment);
  clock.now=clock.now.plus(OrderEmailWorker.TRACKING_WAIT).plusSeconds(1);worker.poll();assertThat(rows.get(id).stage).isEqualTo("SENT");
  UUID stray=store.add(OrderEmailValues.Kind.ORDER_SHIPPED,order,UUID.randomUUID());worker.poll();assertThat(rows.get(stray).stage).isEqualTo("SUPPRESSED");
 }
 @Test void lostFenceNeverSends(){
  contexts.put(order,ctx("ONLINE","PAID",false,null,null));UUID id=store.add(OrderEmailValues.Kind.ORDER_PAID,order,null);
  var claim=store.claim().orElseThrow();rows.get(id).version++;worker.process(claim);assertThat(ses.calls).isZero();
 }
 @Test void backoffIsBounded(){assertThat(OrderEmailWorker.backoff(1)).isEqualTo(Duration.ofSeconds(30));assertThat(OrderEmailWorker.backoff(20)).isEqualTo(Duration.ofMinutes(30));}
}
