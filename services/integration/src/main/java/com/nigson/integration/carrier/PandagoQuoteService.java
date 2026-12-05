package com.nigson.integration.carrier;

import java.time.*;
import java.util.*;
import com.nigson.integration.platform.*;
import com.nigson.integration.providers.PandagoAdapter;
import com.nigson.integration.providers.GeocodingProvider;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.*;
import tools.jackson.databind.JsonNode;

/** Side-effect-free PandaGo rate read. Order confirmation is a separate durable workflow. */
public final class PandagoQuoteService {
 private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(PandagoQuoteService.class);
 private final GeocodingProvider geocoder;
 private final PandagoAdapter provider;private final PlatformStore store;private final AuditWriter audit;private final Clock clock;private final String approval;private final Instant approvedUntil;
 public PandagoQuoteService(PandagoAdapter provider,PlatformStore store,AuditWriter audit,Clock clock,String approval,Instant approvedUntil){this(provider,store,audit,clock,approval,approvedUntil,address->{throw new Problem.Failure(ProblemCode.GEOCODING_NOT_CONFIGURED);});
 }
 public PandagoQuoteService(PandagoAdapter provider,PlatformStore store,AuditWriter audit,Clock clock,String approval,Instant approvedUntil,GeocodingProvider geocoder){
  this.geocoder=Objects.requireNonNull(geocoder);
  if(provider==null||store==null||audit==null||clock==null||approval==null||!approval.matches("[A-Za-z0-9][A-Za-z0-9:_-]{0,119}")||approvedUntil==null)throw new IllegalArgumentException("PANDAGO_APPROVAL_REQUIRED");
  this.provider=provider;this.store=store;this.audit=audit;this.clock=clock;this.approval=approval;this.approvedUntil=approvedUntil;
 }
 public String mode(){return provider.mode()==ProviderHttp.Mode.TEST?"SANDBOX":provider.mode().name();}
 public String accountHash(){return provider.accountFingerprint();}
 private void proof(PrivateWorkload.Proof proof){proof(proof,"API-182");}
 private void proof(PrivateWorkload.Proof proof,String api){
  var route=PrivateWorkload.ROUTES.stream().filter(r->r.api().equals(api)).findFirst().orElseThrow(ActorAssertion::denied);
  if(proof==null||!route.equals(proof.route())||!route.client().equals(proof.client())||proof.subject()==null||!proof.subject().matches("[\\x21-\\x7e]{1,100}")||proof.actor()==null||!proof.actor().scopes().contains(route.scope()))throw ActorAssertion.denied();
 }
 private PandagoAdapter.Location location(CarrierValues.Address address){return location(address.line1(),address.line2(),address.city(),address.region(),address.postalCode(),address.countryCode(),address.latitude(),address.longitude());}
 private PandagoAdapter.Location location(String line1,String line2,String city,String region,String postalCode,String countryCode,java.math.BigDecimal latitude,java.math.BigDecimal longitude){
  var point=latitude!=null&&longitude!=null
   ? new GeocodingProvider.Point(latitude,longitude)
   : geocoder.resolve(new GeocodingProvider.Address(line1,line2,city,region,postalCode,countryCode));
  var lines=new ArrayList<String>();lines.add(line1);if(line2!=null)lines.add(line2);lines.add(city);if(region!=null)lines.add(region);if(postalCode!=null)lines.add(postalCode);
  return new PandagoAdapter.Location(String.join(", ",lines),point.latitude(),point.longitude());
 }
 /**
  * Read-only delivery coverage (API-248). Asks PandaGo to price the destination
  * from the configured outlet; nothing is stored, reserved or booked. A provider
  * 422 is the provider's own "cannot deliver here" outcome. Geocoding failures
  * propagate so the customer can pin the address.
  */
 public CarrierValues.Coverage coverage(PrivateWorkload.Proof proof,CarrierValues.CoverageInput input){
  proof(proof,"API-248");if(input==null)throw ApiValues.invalid();
  if(!approvedUntil.isAfter(clock.instant())){LOG.warn("PANDAGO_COVERAGE_UNAVAILABLE reason=approval_expired");throw new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);}
  var destination=location(input.line1(),input.line2(),input.city(),input.region(),input.postalCode(),input.countryCode(),input.latitude(),input.longitude());
  try{provider.quote(destination,null);}
  catch(ProviderHttp.Failure rejected){
   if(!rejected.uncertain&&rejected.status==422){LOG.info("PANDAGO_COVERAGE result=NOT_SERVICEABLE");return new CarrierValues.Coverage("NOT_SERVICEABLE",clock.instant());}
   LOG.warn("PANDAGO_COVERAGE_UNAVAILABLE reason=provider_http status={} uncertain={}",rejected.status,rejected.uncertain);throw rejected;
  }
  LOG.info("PANDAGO_COVERAGE result=DELIVERABLE");return new CarrierValues.Coverage("DELIVERABLE",clock.instant());
 }
 public CarrierValues.Quote quote(PrivateWorkload.Proof proof,CarrierValues.QuoteInput input,UUID correlation){
  proof(proof);if(input==null||input.shipper()!=null||input.serviceCode()!=null||correlation==null||correlation.equals(new UUID(0,0)))throw ApiValues.invalid();
  if(!approvedUntil.isAfter(clock.instant())){LOG.warn("PANDAGO_QUOTE_UNAVAILABLE reason=approval_expired");throw new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);}
  if("SCHEDULED".equals(input.deliveryMode())&&(input.preorderedFor().isBefore(clock.instant().plus(Duration.ofMinutes(45)))||input.preorderedFor().isAfter(clock.instant().plus(Duration.ofDays(7)))))throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
  var destination=location(input.destination());
  PandagoAdapter.Estimate estimate;PandagoAdapter.Quote quote;
  try{
   estimate=provider.estimate(input.commandId(),new PandagoAdapter.Recipient(input.destination().recipient(),input.destination().phone(),destination),new java.math.BigDecimal(input.orderAmount()),"Nigson checkout order "+input.cartId());
   quote=provider.quote(destination,input.preorderedFor());
  }catch(ProviderHttp.Failure rejected){
   // A read-only quote the provider refuses (for example an address outside the
   // deliverable range) is a rule outcome, not an outage; retrying cannot help.
   if(!rejected.uncertain&&rejected.status==422)throw new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);
   LOG.warn("PANDAGO_QUOTE_UNAVAILABLE reason=provider_http status={} uncertain={}",rejected.status,rejected.uncertain);
   throw rejected;
  }Instant latest=clock.instant().plusSeconds(300);Instant expires=quote.expiresAt().isBefore(approvedUntil)?quote.expiresAt():approvedUntil;if(latest.isBefore(expires))expires=latest;
  if(!expires.isAfter(clock.instant())){LOG.warn("PANDAGO_QUOTE_UNAVAILABLE reason=quote_expired");throw new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);}
  var result=new CarrierValues.Quote("PANDAGO","PANDAGO","NGN",quote.fee().setScale(2).toPlainString(),expires,quote.id(),
   estimate.fee().setScale(2).toPlainString(),estimate.estimatedPickupTime(),estimate.estimatedDeliveryTime(),estimate.deliveryDuration(),estimate.lowerBound(),estimate.upperBound());
  String principal="nigson-commerce:carrier:"+proof.actor().party();
  var response=store.executeLocal(principal,"API-182",input.commandId().toString(),EventCodec.JSON.valueToTree(Map.of("request",input,"mode",mode(),"approval",approval,"accountHash",accountHash())),db->{
   proof(proof);if(!approvedUntil.isAfter(clock.instant())||!result.expiresAt().isAfter(clock.instant()))throw new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);
   audit.append(proof.actor().party().toString(),AuditValues.ActorKind.USER,AuditValues.Action.CHECKOUT_QUOTE,AuditValues.Resource.CART,input.cartId(),correlation,AuditValues.Reason.VERIFIED_PROVIDER,null,Map.of("amount",result.amount(),"currency","NGN","approval",approval),null);
   return new PlatformStore.Response(200,EventCodec.JSON.valueToTree(result),input.cartId());
  });
  return EventCodec.JSON.treeToValue(response.body(),CarrierValues.Quote.class);
 }
}
