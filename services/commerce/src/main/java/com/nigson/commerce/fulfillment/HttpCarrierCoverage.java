package com.nigson.commerce.fulfillment;

import java.math.BigDecimal;
import java.net.*;
import java.net.http.*;
import java.time.*;
import java.util.*;
import java.util.function.Function;
import com.nigson.shared.security.*;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;

/** Signed read-only API-248 coverage call; no redirect, retry or customer-selected target. */
public final class HttpCarrierCoverage {
 public static final PrivateWorkload.Route ROUTE=PrivateWorkload.ROUTES.stream().filter(r->r.api().equals("API-248")&&r.client().equals("nigson-commerce")&&r.owner().equals("integration")).findFirst().orElseThrow();
 private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(HttpCarrierCoverage.class);
 public record Destination(String line1,String line2,String city,String region,String postalCode,String countryCode,BigDecimal latitude,BigDecimal longitude){@Override public String toString(){return "CoverageDestination[protected]";}}
 public record Result(String status,Instant checkedAt,String accountHash){}
 private final URI base;private final HttpClient http;private final Function<PrivateWorkload.Route,String> credentials;private final Clock clock;private final String mode,accountHash;
 public HttpCarrierCoverage(String env,String target,Function<PrivateWorkload.Route,String> credentials,Clock clock,String mode,String accountHash){
  base=com.nigson.commerce.security.IntegrationTarget.of(env,target);
  if(accountHash==null||!accountHash.matches("[a-f0-9]{64}")||mode==null||!Set.of("MOCK","SANDBOX","LIVE").contains(mode)||env.equals("prod")&&!mode.equals("LIVE")||mode.equals("MOCK")&&!Set.of("local","test").contains(env))throw new IllegalArgumentException("CARRIER_COVERAGE_MODE_REQUIRED");
  this.credentials=Objects.requireNonNull(credentials);this.clock=Objects.requireNonNull(clock);this.mode=mode;this.accountHash=accountHash;
  http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).followRedirects(HttpClient.Redirect.NEVER).build();
 }
 public static byte[] body(Destination d){
  var node=EventCodec.JSON.createObjectNode();node.put("line1",d.line1());node.put("line2",d.line2());node.put("city",d.city());node.put("region",d.region());node.put("postalCode",d.postalCode());node.put("countryCode",d.countryCode());node.put("latitude",d.latitude());node.put("longitude",d.longitude());
  return EventCodec.JSON.writeValueAsBytes(node);
 }
 public Result check(Destination destination,String assertion,UUID correlation){
  com.nigson.commerce.security.IdentityKeys.outsideTransaction();
  if(destination==null||assertion==null||assertion.isBlank()||assertion.length()>16384||correlation==null||correlation.equals(new UUID(0,0)))throw ApiValues.invalid();
  String token;try{token=credentials.apply(ROUTE);}catch(RuntimeException denied){throw unavailable("workload_token");}if(token==null||token.isBlank()||token.length()>16384)throw unavailable("workload_token");
  var request=HttpRequest.newBuilder(base.resolve(ROUTE.path())).timeout(Duration.ofSeconds(20)).header("Authorization","Bearer "+token).header("X-Nigson-Actor",assertion).header("X-Correlation-ID",correlation.toString()).header("Content-Type","application/json").header("Accept","application/json").POST(HttpRequest.BodyPublishers.ofByteArray(body(destination)));
  var trace=com.nigson.shared.observability.WireContext.traceparent();if(trace!=null)request.header("traceparent",trace);
  HttpResponse<byte[]> response;
  try{response=http.send(request.build(),HttpResponse.BodyHandlers.ofByteArray());}
  catch(InterruptedException interrupted){Thread.currentThread().interrupt();throw unavailable("transport_interrupted");}
  catch(Exception failure){throw unavailable("transport_"+failure.getClass().getSimpleName());}
  if(response.body().length>16384)throw unavailable("response_size");
  try{
   if(response.statusCode()!=200){
    if(Set.of(400,403,404,422,503).contains(response.statusCode())&&header(response,"Content-Type").split(";",2)[0].strip().equals("application/problem+json")){
     String code=EventCodec.JSON.readTree(response.body()).path("code").asString();
     for(var safe:List.of(ProblemCode.ADDRESS_NOT_LOCATED,ProblemCode.GEOCODING_NOT_CONFIGURED,ProblemCode.GEOCODING_ACCESS_DENIED,ProblemCode.GEOCODING_RATE_LIMITED,ProblemCode.GEOCODING_UNAVAILABLE,ProblemCode.FEATURE_DISABLED,ProblemCode.PROVIDER_MODE_MISMATCH))if(safe.name().equals(code)&&safe.status==response.statusCode())throw new Problem.Failure(safe);
    }
    throw unavailable("integration_status_"+response.statusCode());
   }
   if(!header(response,"Content-Type").split(";",2)[0].strip().equals("application/json"))throw unavailable("response_content_type");
   if(!mode.equals(header(response,"X-Nigson-Carrier-Mode")))throw new Problem.Failure(ProblemCode.PROVIDER_MODE_MISMATCH);
   String account=header(response,"X-Nigson-Carrier-Account-SHA256");if(!accountHash.equals(account))throw new Problem.Failure(ProblemCode.PROVIDER_MODE_MISMATCH);
   var node=EventCodec.JSON.readTree(response.body());
   if(!node.isObject()||!node.propertyNames().equals(Set.of("status","checkedAt"))||!node.path("status").isString()||!node.path("checkedAt").isString())throw unavailable("response_fields");
   String status=node.path("status").asString();if(!Set.of("DELIVERABLE","NOT_SERVICEABLE").contains(status))throw unavailable("response_status");
   Instant checked=ApiValues.instant(node.path("checkedAt").asString());if(checked.isAfter(clock.instant().plusSeconds(60))||checked.isBefore(clock.instant().minusSeconds(300)))throw unavailable("response_checked_at");
   return new Result(status,checked,account);
  }catch(Problem.Failure safe){throw safe;}catch(RuntimeException invalid){throw unavailable("response_invalid");}
 }
 private static Problem.Failure unavailable(String reason){LOG.warn("CARRIER_COVERAGE_UNAVAILABLE reason={}",reason);return new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);}
 private static String header(HttpResponse<?> response,String name){var values=response.headers().allValues(name);if(values.size()!=1)throw unavailable("response_header");return values.getFirst();}
}
