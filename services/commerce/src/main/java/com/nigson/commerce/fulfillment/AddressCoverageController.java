package com.nigson.commerce.fulfillment;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.ActorAssertion;
import com.nigson.shared.observability.WireContext;
import com.nigson.commerce.security.SessionCookies;

/** API-249: read-only PandaGo coverage for an owned saved address; no query or body. */
@RestController
@ConditionalOnProperty(name="NIGSON_SECURITY_ENABLED",havingValue="true")
public final class AddressCoverageController {
 private final ObjectProvider<AddressCoverageService> service;private final SessionCookies cookies;
 public AddressCoverageController(ObjectProvider<AddressCoverageService> service,SessionCookies cookies){this.service=service;this.cookies=cookies;}
 @PostMapping(value="/api/v1/me/addresses/{id}/delivery-coverage",produces="application/json")
 public ResponseEntity<AddressCoverageService.Coverage> coverage(HttpServletRequest request,@PathVariable String id)throws java.io.IOException{
  if(!request.getParameterMap().isEmpty()||request.getInputStream().read()!=-1)throw ApiValues.invalid();
  var auth=SecurityContextHolder.getContext().getAuthentication();if(auth==null||!auth.isAuthenticated())throw new Problem.Failure(ProblemCode.AUTH_REQUIRED);if(!(auth.getPrincipal() instanceof ActorAssertion.Actor actor))throw new Problem.Failure(ProblemCode.ACCESS_DENIED);
  var current=service.getIfAvailable();if(current==null)throw new Problem.Failure(ProblemCode.FEATURE_DISABLED);
  var correlation=WireContext.current()==null?WireContext.correlation(null):WireContext.current().correlationId;
  return ResponseEntity.ok().header("Cache-Control","no-store").body(current.check(actor,cookies.read(request),ApiValues.uuid(id),correlation));
 }
}
