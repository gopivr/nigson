package com.nigson.integration.notification;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import java.util.function.Function;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import com.nigson.integration.provider.PrivateHttp;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.PrivateTarget;
import com.nigson.shared.security.PrivateWorkload;

/** Fixed Commerce API-122 context read and API-133 outcome record over private workload HTTP. */
public class OrderEmailCommerceClient {
 private static final PrivateWorkload.Route CONTEXT=route("API-122"),OUTCOME=route("API-133");
 private final URI base;private final HttpClient http;private final Function<PrivateWorkload.Route,String> credentials;
 public OrderEmailCommerceClient(String env,String endpoint,Function<PrivateWorkload.Route,String> credentials){
  URI uri=URI.create(endpoint==null?"":endpoint);
  if(!Set.of("local","test","dev","qa","stage","prod").contains(env)||uri.getHost()==null||uri.getUserInfo()!=null||uri.getQuery()!=null||uri.getFragment()!=null||!Set.of("","/").contains(uri.getPath()==null?"":uri.getPath()))throw new IllegalArgumentException("ORDER_EMAIL_COMMERCE_CONFIG_REQUIRED");
  if(Set.of("local","test").contains(env)){if(!"http".equals(uri.getScheme())||!Set.of("commerce","127.0.0.1","localhost").contains(uri.getHost()))throw new IllegalArgumentException("LOCAL_PRIVATE_TARGET_REQUIRED");}
  else if(!PrivateTarget.transport(env,uri)||!uri.getHost().endsWith(".internal")||!PrivateTarget.port(env,uri))throw new IllegalArgumentException("APPROVED_PRIVATE_HTTPS_REQUIRED");
  base=uri;this.credentials=Objects.requireNonNull(credentials);http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).followRedirects(HttpClient.Redirect.NEVER).build();
 }
 /** NOT_FOUND means the recipient does not qualify (inactive, blank or unverified account email); other failures are transient. */
 public OrderEmailValues.Context context(UUID order,UUID correlation){
  outside();
  try{
   var request=HttpRequest.newBuilder(base.resolve(CONTEXT.path().replace("{orderId}",order.toString()))).timeout(Duration.ofSeconds(5)).header("Authorization","Bearer "+token(CONTEXT)).header("Accept","application/json").header("X-Correlation-ID",correlation.toString()).GET().build();
   var response=PrivateHttp.send(http,request,65536,Duration.ofSeconds(6));
   if(response.statusCode()==404)throw new Problem.Failure(ProblemCode.NOT_FOUND);
   if(response.statusCode()==422)throw new Problem.Failure(ProblemCode.NOTIFICATION_RULE_VIOLATION);
   if(response.statusCode()!=200||!json(response))throw new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);
   return OrderEmailValues.context(EventCodec.JSON.readTree(response.body()),order);
  }catch(Problem.Failure safe){throw safe;}catch(RuntimeException unavailable){throw new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);}
 }
 /** Returns true only after Commerce acknowledged the immutable job/state outcome. */
 public boolean report(UUID job,UUID order,String state,String providerReference){
  outside();if(!Set.of("SENT","FAILED","SUPPRESSED","UNKNOWN").contains(state))throw ApiValues.invalid();
  try{
   var body=EventCodec.JSON.createObjectNode().put("jobId",job.toString()).put("resourceId",order.toString()).put("state",state);if(providerReference!=null)body.put("providerReference",providerReference);
   var request=HttpRequest.newBuilder(base.resolve(OUTCOME.path())).timeout(Duration.ofSeconds(5)).header("Authorization","Bearer "+token(OUTCOME)).header("Content-Type","application/json").header("Accept","application/json").header("Idempotency-Key","oe-"+job+"-"+state).header("X-Correlation-ID",UUID.randomUUID().toString()).POST(HttpRequest.BodyPublishers.ofByteArray(EventCodec.JSON.writeValueAsBytes(body))).build();
   var response=PrivateHttp.send(http,request,4096,Duration.ofSeconds(6));
   if(response.statusCode()!=200||!json(response))return false;var value=EventCodec.JSON.readTree(response.body());return value.isObject()&&value.size()==1&&value.path("acknowledged").isBoolean()&&value.path("acknowledged").asBoolean();
  }catch(RuntimeException unavailable){return false;}
 }
 private String token(PrivateWorkload.Route route){String token=credentials.apply(route);if(token==null||!token.matches("[A-Za-z0-9._~+/-]{1,16384}={0,2}"))throw new Problem.Failure(ProblemCode.PROVIDER_UNAVAILABLE);return token;}
 private static boolean json(HttpResponse<byte[]> response){return response.headers().allValues("Content-Type").size()==1&&response.headers().firstValue("Content-Type").orElse("").split(";",2)[0].strip().equals("application/json");}
 private static void outside(){if(TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("PROVIDER_CALL_INSIDE_TRANSACTION");}
 private static PrivateWorkload.Route route(String api){return PrivateWorkload.ROUTES.stream().filter(r->r.api().equals(api)&&r.client().equals("nigson-integration")&&r.owner().equals("commerce")).findFirst().orElseThrow();}
}
