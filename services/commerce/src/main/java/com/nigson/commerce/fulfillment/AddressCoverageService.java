package com.nigson.commerce.fulfillment;

import java.time.*;
import java.util.*;
import java.sql.Timestamp;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.nigson.commerce.pricing.PricingAuthority;
import com.nigson.commerce.security.ActorDelegation;
import com.nigson.shared.security.ActorAssertion;
import com.nigson.shared.problem.*;

/**
 * API-249: whether PandaGo can deliver to a saved address. Reads the owned
 * address, releases the transaction, asks Integration (API-248), then stores
 * the result against the exact address version, carrier mode and account. A
 * stored result is reused for a day; any address edit invalidates it.
 */
public final class AddressCoverageService {
 public record Coverage(UUID addressId,long addressVersion,String status,Instant checkedAt){}
 private record Snapshot(long version,UUID organization,HttpCarrierCoverage.Destination destination,Coverage cached){}
 static final Duration REUSE=Duration.ofHours(24);
 private final JdbcTemplate jdbc;private final TransactionTemplate tx;private final PricingAuthority authority;private final FulfillmentPolicy fulfillment;private final HttpCarrierCoverage client;private final ActorDelegation delegation;private final Clock clock;private final String mode;
 public AddressCoverageService(JdbcTemplate jdbc,PlatformTransactionManager manager,PricingAuthority authority,FulfillmentPolicy fulfillment,HttpCarrierCoverage client,ActorDelegation delegation,Clock clock,String mode){
  this.jdbc=Objects.requireNonNull(jdbc);this.authority=Objects.requireNonNull(authority);this.fulfillment=Objects.requireNonNull(fulfillment);this.client=Objects.requireNonNull(client);this.delegation=Objects.requireNonNull(delegation);this.clock=Objects.requireNonNull(clock);this.mode=Objects.requireNonNull(mode);
  tx=new TransactionTemplate(manager);tx.setTimeout(5);
 }
 public Coverage check(ActorAssertion.Actor actor,String session,UUID address,UUID correlation){
  authority.require(actor,"CUSTOMER");if(address==null||address.equals(new UUID(0,0))||session==null||correlation==null||correlation.equals(new UUID(0,0)))throw ApiValues.invalid();
  fulfillment.require(mode,"PANDAGO");String account=fulfillment.accountHash();
  var snapshot=tx.execute(s->snapshot(actor,address,account));
  if(snapshot.cached()!=null)return snapshot.cached();
  var binding=new ActorAssertion.Binding("integration",HttpCarrierCoverage.ROUTE.scope(),"POST",HttpCarrierCoverage.ROUTE.path(),correlation,ActorAssertion.Binding.bodyHash(HttpCarrierCoverage.body(snapshot.destination())));
  String assertion=snapshot.organization()==null?delegation.issue(session,binding,null):delegation.issue(session,binding,snapshot.organization(),authority.entitlement());
  String status;Instant checked;
  try{var result=client.check(snapshot.destination(),assertion,correlation);fulfillment.requireAccount(result.accountHash());status=result.status();checked=result.checkedAt();}
  catch(Problem.Failure failure){if(failure.code!=ProblemCode.ADDRESS_NOT_LOCATED)throw failure;status="NOT_LOCATED";checked=clock.instant();}
  String finalStatus=status;Instant finalChecked=checked;
  // Store only if the address is unchanged; an edit during the provider call wins.
  tx.executeWithoutResult(s->jdbc.update("UPDATE commerce.address SET coverage_status=?,coverage_address_version=version,coverage_mode=?,coverage_account_hash=?,coverage_checked_at=? WHERE id=? AND party_id=? AND version=? AND deleted_at IS NULL",finalStatus,mode,account,Timestamp.from(finalChecked),address,actor.party(),snapshot.version()));
  return new Coverage(address,snapshot.version(),finalStatus,finalChecked);
 }
 private Snapshot snapshot(ActorAssertion.Actor actor,UUID address,String account){
  jdbc.execute("SET LOCAL statement_timeout='2s'");
  var rows=jdbc.query("SELECT version,organization_id,line1,line2,city,region,postal_code,country_code,latitude,longitude,coverage_status,coverage_address_version,coverage_mode,coverage_account_hash,coverage_checked_at FROM commerce.address WHERE id=? AND party_id=? AND deleted_at IS NULL",(r,n)->{
   long version=r.getLong(1);UUID organization=r.getObject(2,UUID.class);
   var destination=new HttpCarrierCoverage.Destination(r.getString(3),r.getString(4),r.getString(5),r.getString(6),r.getString(7),r.getString(8),r.getBigDecimal(9),r.getBigDecimal(10));
   Coverage cached=null;Timestamp at=r.getTimestamp(15);
   if(r.getString(11)!=null&&at!=null&&r.getLong(12)==version&&mode.equals(r.getString(13))&&account.equals(r.getString(14))&&at.toInstant().plus(REUSE).isAfter(clock.instant()))cached=new Coverage(address,version,r.getString(11),at.toInstant());
   return new Snapshot(version,organization,destination,cached);
  },address,actor.party());
  if(rows.size()!=1)throw new Problem.Failure(ProblemCode.NOT_FOUND);var row=rows.getFirst();
  authority.currentContext(actor,row.organization(),false);if(row.organization()!=null)authority.organization(actor,row.organization(),false);
  if(!"NG".equals(row.destination().countryCode()))throw FulfillmentValues.rule();
  return row;
 }
}
