package com.nigson.commerce.fulfillment;

import java.math.BigDecimal;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import com.sun.net.httpserver.HttpServer;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class HttpCarrierCoverageTest {
 private static final String ACCOUNT="1".repeat(64);
 private final HttpCarrierCoverage.Destination pinned=new HttpCarrierCoverage.Destination("Synthetic Street",null,"Lagos","Lagos",null,"NG",new BigDecimal("6.5244"),new BigDecimal("3.3792"));
 private record Reply(int status,String contentType,String mode,String account,Object body){}
 private HttpServer server(AtomicReference<Reply> reply,List<String> seen)throws Exception{
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
  server.createContext("/internal/v1/carrier/coverage",x->{seen.add(x.getRequestHeaders().getFirst("Authorization"));seen.add(x.getRequestHeaders().getFirst("X-Nigson-Actor"));seen.add(new String(x.getRequestBody().readAllBytes(),StandardCharsets.UTF_8));
   var r=reply.get();byte[] b=EventCodec.JSON.writeValueAsBytes(r.body());x.getResponseHeaders().add("Content-Type",r.contentType());if(r.mode()!=null)x.getResponseHeaders().add("X-Nigson-Carrier-Mode",r.mode());if(r.account()!=null)x.getResponseHeaders().add("X-Nigson-Carrier-Account-SHA256",r.account());x.sendResponseHeaders(r.status(),b.length);x.getResponseBody().write(b);x.close();});
  server.start();return server;
 }
 private HttpCarrierCoverage client(HttpServer server){return new HttpCarrierCoverage("test","http://127.0.0.1:"+server.getAddress().getPort(),route->{assertThat(route.api()).isEqualTo("API-248");return "mock-workload-token";},Clock.systemUTC(),"MOCK",ACCOUNT);}
 private static Map<String,Object> ok(String status){return Map.of("status",status,"checkedAt",Instant.now().toString());}

 @Test void sendsSignedClosedDestinationWithoutRecipientIdentityAndReadsDeliverable()throws Exception{
  var seen=new ArrayList<String>();var reply=new AtomicReference<>(new Reply(200,"application/json","MOCK",ACCOUNT,ok("DELIVERABLE")));var server=server(reply,seen);
  try{
   var result=client(server).check(pinned,"mock-signed-assertion",UUID.randomUUID());
   assertThat(result.status()).isEqualTo("DELIVERABLE");assertThat(result.accountHash()).isEqualTo(ACCOUNT);
   assertThat(seen.subList(0,2)).containsExactly("Bearer mock-workload-token","mock-signed-assertion");
   var body=EventCodec.JSON.readTree(seen.get(2));
   assertThat(body.propertyNames()).containsExactlyInAnyOrder("line1","line2","city","region","postalCode","countryCode","latitude","longitude");
   assertThat(seen.get(2)).isEqualTo(new String(HttpCarrierCoverage.body(pinned),StandardCharsets.UTF_8));
   reply.set(new Reply(200,"application/json","MOCK",ACCOUNT,ok("NOT_SERVICEABLE")));
   assertThat(client(server).check(pinned,"mock-signed-assertion",UUID.randomUUID()).status()).isEqualTo("NOT_SERVICEABLE");
  }finally{server.stop(0);}
 }
 @Test void wrongModeOrAccountIsAMismatchNotACoverageAnswer()throws Exception{
  var reply=new AtomicReference<>(new Reply(200,"application/json","LIVE",ACCOUNT,ok("DELIVERABLE")));var server=server(reply,new ArrayList<>());
  try{
   assertThatThrownBy(()->client(server).check(pinned,"a",UUID.randomUUID())).isInstanceOfSatisfying(Problem.Failure.class,f->assertThat(f.code).isEqualTo(ProblemCode.PROVIDER_MODE_MISMATCH));
   reply.set(new Reply(200,"application/json","MOCK","2".repeat(64),ok("DELIVERABLE")));
   assertThatThrownBy(()->client(server).check(pinned,"a",UUID.randomUUID())).isInstanceOfSatisfying(Problem.Failure.class,f->assertThat(f.code).isEqualTo(ProblemCode.PROVIDER_MODE_MISMATCH));
  }finally{server.stop(0);}
 }
 @Test void unknownStatusExtraFieldsAndOutagesAreUnavailable()throws Exception{
  var reply=new AtomicReference<>(new Reply(200,"application/json","MOCK",ACCOUNT,ok("MAYBE")));var server=server(reply,new ArrayList<>());
  try{
   for(var r:List.of(new Reply(200,"application/json","MOCK",ACCOUNT,ok("MAYBE")),new Reply(200,"application/json","MOCK",ACCOUNT,Map.of("status","DELIVERABLE","checkedAt",Instant.now().toString(),"fee","100.00")),new Reply(503,"application/problem+json",null,null,Map.of("code","PROVIDER_UNAVAILABLE")),new Reply(500,"application/json",null,null,Map.of()))){
    reply.set(r);assertThatThrownBy(()->client(server).check(pinned,"a",UUID.randomUUID())).isInstanceOfSatisfying(Problem.Failure.class,f->assertThat(f.code).isEqualTo(ProblemCode.PROVIDER_UNAVAILABLE));
   }
  }finally{server.stop(0);}
 }
 @Test void addressLookupProblemsPassThrough()throws Exception{
  var reply=new AtomicReference<>(new Reply(422,"application/problem+json",null,null,Map.of("code","ADDRESS_NOT_LOCATED")));var server=server(reply,new ArrayList<>());
  try{
   for(var expected:List.of(ProblemCode.ADDRESS_NOT_LOCATED,ProblemCode.GEOCODING_NOT_CONFIGURED,ProblemCode.GEOCODING_UNAVAILABLE)){reply.set(new Reply(expected.status,"application/problem+json",null,null,Map.of("code",expected.name())));
    assertThatThrownBy(()->client(server).check(pinned,"a",UUID.randomUUID())).isInstanceOfSatisfying(Problem.Failure.class,f->assertThat(f.code).isEqualTo(expected));}
  }finally{server.stop(0);}
 }
 @Test void productionRequiresLiveAndAKnownAccount(){
  assertThatThrownBy(()->new HttpCarrierCoverage("prod","https://integration.internal",r->"t",Clock.systemUTC(),"SANDBOX",ACCOUNT)).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->new HttpCarrierCoverage("test","http://127.0.0.1:9",r->"t",Clock.systemUTC(),"MOCK",null)).isInstanceOf(IllegalArgumentException.class);
 }
}
