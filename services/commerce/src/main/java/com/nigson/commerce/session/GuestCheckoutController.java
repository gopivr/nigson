package com.nigson.commerce.session;
import java.util.*;
import jakarta.servlet.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import tools.jackson.databind.JsonNode;
import com.nigson.commerce.party.PartyValues;
import com.nigson.commerce.security.SessionCookies;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.ActorAssertion;
import com.nigson.shared.observability.WireContext;

/** ADR-037: API-250 starts a guest-checkout session; API-251 records the guest's receipt contact. */
@RestController
@ConditionalOnProperty(name="NIGSON_SECURITY_ENABLED",havingValue="true")
public class GuestCheckoutController {
 private final GuestCheckoutService guests;private final SessionService sessions;private final SessionCookies cookies;private final byte[] abuseKey;
 public GuestCheckoutController(GuestCheckoutService guests,SessionService sessions,SessionCookies cookies,@org.springframework.beans.factory.annotation.Value("${NIGSON_BFF_CLIENT_SECRET}")String secret){this.guests=guests;this.sessions=sessions;this.cookies=cookies;this.abuseKey=secret.getBytes(java.nio.charset.StandardCharsets.UTF_8);}
 @PostMapping(value="/bff/guest",consumes="application/json",produces="application/json")
 public ResponseEntity<SessionView> start(HttpServletRequest r,HttpServletResponse s,@RequestBody JsonNode input){
  // Same-origin browser fetches always send Origin; BrowserBoundary has already checked it against the allowlist.
  if(!r.getParameterMap().isEmpty()||r.getHeader("Origin")==null||input==null||!input.isObject()||!input.isEmpty())throw ApiValues.invalid();
  String existing=cookies.read(r);
  if(existing!=null){var current=sessions.view(existing);if(current.authenticated()||current.guest())return ResponseEntity.ok().header("Cache-Control","no-store").body(current);}
  String id=guests.start(AuditValues.ipFingerprint(abuseKey,r.getRemoteAddr()));
  cookies.write(r,s,id);
  return ResponseEntity.status(201).header("Cache-Control","no-store").body(sessions.view(id));
 }
 @PutMapping(value="/api/v1/me/guest-contact",consumes="application/json",produces="application/json")
 public ResponseEntity<PartyValues.Profile> contact(HttpServletRequest r,@RequestBody JsonNode input){
  if(!r.getParameterMap().isEmpty())throw ApiValues.invalid();
  var auth=SecurityContextHolder.getContext().getAuthentication();if(auth==null||!auth.isAuthenticated())throw new Problem.Failure(ProblemCode.AUTH_REQUIRED);
  if(!(auth.getPrincipal() instanceof ActorAssertion.Actor actor))throw new Problem.Failure(ProblemCode.ACCESS_DENIED);
  var keys=Collections.list(r.getHeaders("Idempotency-Key"));if(keys.size()!=1)throw ApiValues.invalid();
  var correlation=WireContext.current()==null?WireContext.correlation(null):WireContext.current().correlationId;
  var profile=guests.contact(actor,GuestCheckoutService.contact(input),keys.getFirst(),correlation);
  return ResponseEntity.ok().header("Cache-Control","no-store").eTag(Long.toString(profile.version())).body(profile);
 }
}
