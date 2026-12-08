package com.nigson.commerce.session;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import com.nigson.commerce.party.PartyValues;
import com.nigson.commerce.platform.*;
import com.nigson.commerce.security.*;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.ActorAssertion;

/**
 * ADR-037 guest checkout. A guest is a Commerce party with the guest issuer and
 * no Keycloak identity, bound to one tokenless server-side BFF session. Contact
 * details are supplied at checkout; nothing is sent to a provider here.
 */
public final class GuestCheckoutService {
 static final int PER_SOURCE_PER_HOUR=20,GLOBAL_PER_HOUR=20000;
 public record Started(String sessionId,SessionView view){@Override public String toString(){return "Started[protected]";}}
 public record Contact(String displayName,String email){@Override public String toString(){return "Contact[protected]";}}
 private final JdbcTemplate jdbc;private final TransactionTemplate tx;private final SessionStore sessions;private final AuditWriter audit;private final PlatformStore commands;private final Clock clock;
 public GuestCheckoutService(JdbcTemplate jdbc,TransactionTemplate tx,SessionStore sessions,AuditWriter audit,PlatformStore commands,Clock clock){this.jdbc=jdbc;this.tx=tx;this.sessions=sessions;this.audit=audit;this.commands=commands;this.clock=clock;}

 /** Provision a guest party and its session under a shared per-source and global hourly admission budget. */
 public String start(String remoteHash){
  if(remoteHash==null||!remoteHash.matches("[a-f0-9]{64}"))throw ApiValues.invalid();
  return tx.execute(status->{
   Instant now=clock.instant();
   jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,"bff-guest-budget");
   jdbc.update("DELETE FROM commerce.guest_admission WHERE admitted_at<?",java.sql.Timestamp.from(now.minus(Duration.ofHours(1))));
   Integer own=jdbc.queryForObject("SELECT count(*) FROM commerce.guest_admission WHERE remote_hash=?",Integer.class,remoteHash);
   Integer all=jdbc.queryForObject("SELECT count(*) FROM (SELECT 1 FROM commerce.guest_admission LIMIT ?) b",Integer.class,GLOBAL_PER_HOUR);
   if(own==null||all==null||own>=PER_SOURCE_PER_HOUR||all>=GLOBAL_PER_HOUR)throw new Problem.Failure(ProblemCode.RATE_LIMITED);
   jdbc.update("INSERT INTO commerce.guest_admission(id,remote_hash,admitted_at) VALUES (?,?,?)",EventCodec.uuid7(now),remoteHash,java.sql.Timestamp.from(now));
   UUID party=EventCodec.uuid7(now);
   jdbc.update("INSERT INTO commerce.party(id,created_by,updated_by,identity_issuer,identity_subject,email,email_verified,display_name) VALUES (?,'guest-checkout','guest-checkout',?,?,'',false,'')",party,ActorAssertion.GUEST_ISSUER,party.toString());
   jdbc.update("INSERT INTO commerce.customer_profile(id,created_by,updated_by,party_id) VALUES (?,'guest-checkout','guest-checkout',?)",EventCodec.uuid7(now),party);
   audit.append("guest-checkout",AuditValues.ActorKind.SYSTEM,AuditValues.Action.PARTY_PROVISION,AuditValues.Resource.PARTY,party,correlation(now),AuditValues.Reason.SECURITY_POLICY,null,Map.of("version",0,"kind","GUEST"),null);
   return sessions.startGuest(SessionRecord.guest(party,now,JdbcSessionTrust.opaque()));
  });
 }

 public static Contact contact(JsonNode input){
  PartyValues.object(input,Set.of("displayName","email"),false);
  if(input.size()!=2||!input.get("displayName").isString()||!input.get("email").isString())throw ApiValues.invalid();
  String name=PartyValues.text(input.get("displayName").asString(),160,false),email=PartyValues.text(input.get("email").asString(),254,false);
  if(name.length()<2||!email.matches("[^@\\s]{1,64}@[^@\\s]+\\.[^@\\s]{2,}"))throw ApiValues.invalid();
  return new Contact(name,email);
 }

 /** API-251: set the guest's receipt name and email. Account (Keycloak) parties are refused. */
 public PartyValues.Profile contact(ActorAssertion.Actor actor,Contact contact,String key,UUID correlation){
  if(actor==null)throw new Problem.Failure(ProblemCode.AUTH_REQUIRED);
  if(!ActorAssertion.GUEST_ISSUER.equals(actor.identityIssuer())||actor.organization()!=null)throw new Problem.Failure(ProblemCode.ACCESS_DENIED);
  ApiValues.idempotencyKey(key);if(correlation==null)throw ApiValues.invalid();
  var response=commands.executeLocal(actor.party().toString(),"API-251",key,EventCodec.JSON.valueToTree(Map.of("displayName",contact.displayName(),"email",contact.email())),db->{
   var before=jdbc.query("SELECT version FROM commerce.party WHERE id=? AND identity_issuer=? AND identity_subject=? AND status='ACTIVE' FOR UPDATE",(r,n)->r.getLong(1),actor.party(),ActorAssertion.GUEST_ISSUER,actor.party().toString());
   if(before.size()!=1)throw new Problem.Failure(ProblemCode.AUTH_REQUIRED);
   int changed=jdbc.update("UPDATE commerce.party SET display_name=?,email=?,version=version+1,updated_by='guest-checkout',updated_at=? WHERE id=? AND (display_name IS DISTINCT FROM ? OR email IS DISTINCT FROM ?)",contact.displayName(),contact.email(),java.sql.Timestamp.from(clock.instant()),actor.party(),contact.displayName(),contact.email());
   var after=profile(actor.party());
   if(changed==1)audit.append(actor.party().toString(),AuditValues.ActorKind.USER,AuditValues.Action.PROFILE_UPDATE,AuditValues.Resource.PROFILE,actor.party(),correlation,AuditValues.Reason.OPERATOR_REQUEST,Map.of("version",before.getFirst()),Map.of("version",after.version()),null);
   return new PlatformStore.Response(200,EventCodec.JSON.valueToTree(after),actor.party());
  });
  return EventCodec.JSON.treeToValue(response.body(),PartyValues.Profile.class);
 }

 private PartyValues.Profile profile(UUID party){
  var rows=jdbc.query("SELECT p.id,p.display_name,p.email,p.email_verified,c.phone,coalesce(c.locale,'en'),p.version FROM commerce.party p LEFT JOIN commerce.customer_profile c ON c.party_id=p.id WHERE p.id=? AND p.status='ACTIVE'",(r,n)->new PartyValues.Profile(r.getObject(1,UUID.class),r.getString(2),r.getString(3),r.getBoolean(4),r.getString(5),r.getString(6),r.getLong(7)),party);
  if(rows.size()!=1)throw new Problem.Failure(ProblemCode.NOT_FOUND);return rows.getFirst();
 }
 private static UUID correlation(Instant now){var context=com.nigson.shared.observability.WireContext.current();return context==null?EventCodec.uuid7(now):context.correlationId;}
}
