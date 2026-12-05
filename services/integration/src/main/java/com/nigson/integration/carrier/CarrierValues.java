package com.nigson.integration.carrier;

import java.math.*;
import java.time.Instant;
import java.util.*;
import tools.jackson.databind.JsonNode;
import com.nigson.shared.problem.*;
import com.nigson.shared.events.EventCodec;

/** Closed private logistics values; no browser account, transport URL or provider request is accepted. */
public final class CarrierValues {
 private CarrierValues(){}
 public record Address(String recipient,String phone,String line1,String line2,String city,String region,String postalCode,String countryCode,BigDecimal latitude,BigDecimal longitude){
  public Address(String recipient,String phone,String line1,String line2,String city,String region,String postalCode,String countryCode){this(recipient,phone,line1,line2,city,region,postalCode,countryCode,null,null);}
  public Address{text(recipient,160);text(line1,200);optional(line2,200);optional(region,100);optional(postalCode,24);if(phone==null||!phone.matches("\\+[1-9][0-9]{7,14}")||!"NG".equals(countryCode)||(latitude==null)!=(longitude==null)||latitude!=null&&(latitude.abs().compareTo(BigDecimal.valueOf(90))>0||longitude.abs().compareTo(BigDecimal.valueOf(180))>0||latitude.stripTrailingZeros().scale()>6||longitude.stripTrailingZeros().scale()>6))throw ApiValues.invalid();}
  @Override public String toString(){return "CarrierAddress[protected]";}
 }
 public record Parcel(UUID skuId,String quantity,String weightKg,String lengthCm,String widthCm,String heightCm){
  public Parcel{id(skuId);ApiValues.quantity(quantity);ApiValues.quantity(weightKg);dimension(lengthCm);dimension(widthCm);dimension(heightCm);}
 }
 public record QuoteInput(UUID commandId,UUID cartId,String market,String currency,Address shipper,Address destination,List<Parcel> packages,String serviceCode,String orderAmount,String deliveryMode,Instant preorderedFor){
  public QuoteInput(UUID commandId,UUID cartId,String market,String currency,Address shipper,Address destination,List<Parcel> packages,String serviceCode){this(commandId,cartId,market,currency,shipper,destination,packages,serviceCode,"0.00","IMMEDIATE",null);}
  public QuoteInput(UUID commandId,UUID cartId,String market,String currency,Address shipper,Address destination,List<Parcel> packages,String serviceCode,String orderAmount){this(commandId,cartId,market,currency,shipper,destination,packages,serviceCode,orderAmount,"IMMEDIATE",null);}
  public QuoteInput{
   id(commandId);id(cartId);if(!"NG".equals(market)||!"NGN".equals(currency)||destination==null||packages==null||packages.isEmpty()||packages.size()>100)throw ApiValues.invalid();packages=List.copyOf(packages);if(serviceCode!=null)service(serviceCode);money(orderAmount);
   if(deliveryMode==null)deliveryMode="IMMEDIATE";if(!Set.of("IMMEDIATE","SCHEDULED").contains(deliveryMode)||("IMMEDIATE".equals(deliveryMode))!=(preorderedFor==null))throw ApiValues.invalid();
  }
  @Override public String toString(){return "CarrierQuoteInput[protected]";}
 }
 public record Quote(String provider,String serviceCode,String currency,String amount,Instant expiresAt,String providerReference,
                     String estimatedDeliveryAmount,Instant estimatedPickupTime,Instant estimatedDeliveryTime,
                     String deliveryDuration,String lowerBound,String upperBound){
  public Quote(String provider,String serviceCode,String currency,String amount,Instant expiresAt,String providerReference){this(provider,serviceCode,currency,amount,expiresAt,providerReference,null,null,null,null,null,null);}
  public Quote{if(!Set.of("PANDAGO").contains(provider)||!"NGN".equals(currency)||expiresAt==null)throw rule();service(serviceCode);money(amount);optional(providerReference,160);if(estimatedDeliveryAmount!=null)money(estimatedDeliveryAmount);if((estimatedPickupTime==null)!=(estimatedDeliveryTime==null)||(estimatedDeliveryTime==null)!=(deliveryDuration==null)||(deliveryDuration==null)!=(lowerBound==null)||(lowerBound==null)!=(upperBound==null))throw rule();}
 }
 /** Destination for a read-only coverage check; no recipient name or phone is accepted or forwarded. */
 public record CoverageInput(String line1,String line2,String city,String region,String postalCode,String countryCode,BigDecimal latitude,BigDecimal longitude){
  public CoverageInput{text(line1,200);optional(line2,200);text(city,100);optional(region,100);optional(postalCode,24);if(!"NG".equals(countryCode)||(latitude==null)!=(longitude==null))throw ApiValues.invalid();}
  @Override public String toString(){return "CarrierCoverageInput[protected]";}
 }
 /** DELIVERABLE: the provider priced the point from the configured outlet. NOT_SERVICEABLE: the provider refused it as a rule outcome. */
 public record Coverage(String status,Instant checkedAt){public Coverage{if(!Set.of("DELIVERABLE","NOT_SERVICEABLE").contains(status)||checkedAt==null)throw rule();}}
 public static CoverageInput coverageInput(JsonNode node){var fields=Set.of("line1","line2","city","region","postalCode","countryCode","latitude","longitude");closed(node,Set.of("line1","city","countryCode"),fields);return new CoverageInput(str(node,"line1"),nullable(node,"line2"),str(node,"city"),nullable(node,"region"),nullable(node,"postalCode"),str(node,"countryCode"),coordinate(node,"latitude"),coordinate(node,"longitude"));}
 public static Problem.Failure rule(){return new Problem.Failure(ProblemCode.PROVIDER_RULE_VIOLATION);}
 private static void id(UUID id){if(id==null||id.equals(new UUID(0,0)))throw ApiValues.invalid();}
 private static void optional(String value,int max){if(value!=null)text(value,max);}
 private static String text(String value,int max){if(value==null||value.isBlank()||value.length()>max||!value.equals(value.strip())||value.codePoints().anyMatch(c->Character.isISOControl(c)||Character.getType(c)==Character.FORMAT))throw ApiValues.invalid();return value;}
 public static String service(String value){if(value==null||!value.matches("[A-Z][A-Z0-9_]{0,79}"))throw ApiValues.invalid();return value;}
 private static BigDecimal dimension(String value){var decimal=ApiValues.money(value,true);if(decimal.signum()<=0)throw ApiValues.invalid();try{decimal.setScale(0,RoundingMode.CEILING).intValueExact();}catch(ArithmeticException invalid){throw ApiValues.invalid();}return decimal;}
 private static BigDecimal money(String value){if(value==null||!value.matches("[0-9]{1,15}(\\.[0-9]{1,2})?"))throw rule();return new BigDecimal(value).setScale(2);}
 private static void closed(JsonNode node,Set<String> required,Set<String> allowed){if(node==null||!node.isObject()||!node.propertyNames().containsAll(required)||!allowed.containsAll(node.propertyNames()))throw ApiValues.invalid();}
 private static String str(JsonNode node,String name){var value=node.get(name);if(value==null||!value.isString())throw ApiValues.invalid();return value.asString();}
 private static String nullable(JsonNode node,String name){var value=node.get(name);return value==null||value.isNull()?null:str(node,name);}
 public static Address address(JsonNode node){var fields=Set.of("recipient","phone","line1","line2","city","region","postalCode","countryCode","latitude","longitude");closed(node,fields,fields);return new Address(str(node,"recipient"),str(node,"phone"),str(node,"line1"),nullable(node,"line2"),str(node,"city"),nullable(node,"region"),nullable(node,"postalCode"),str(node,"countryCode"),coordinate(node,"latitude"),coordinate(node,"longitude"));}
 private static BigDecimal coordinate(JsonNode node,String name){var value=node.get(name);if(value==null||value.isNull())return null;if(!value.isNumber())throw ApiValues.invalid();var result=value.decimalValue();BigDecimal limit=name.equals("latitude")?BigDecimal.valueOf(90):BigDecimal.valueOf(180);if(result.abs().compareTo(limit)>0||result.stripTrailingZeros().scale()>6)throw ApiValues.invalid();return result;}
 public static QuoteInput quoteInput(JsonNode node){
  closed(node,Set.of("commandId","cartId","market","currency","destination","packages","orderAmount"),Set.of("commandId","cartId","market","currency","shipper","destination","packages","serviceCode","orderAmount","deliveryMode","preorderedFor"));var rows=node.get("packages");if(!rows.isArray()||rows.isEmpty()||rows.size()>100)throw ApiValues.invalid();var parcels=new ArrayList<Parcel>();for(var row:rows){var fields=Set.of("skuId","quantity","weightKg","lengthCm","widthCm","heightCm");closed(row,fields,fields);parcels.add(new Parcel(ApiValues.uuid(str(row,"skuId")),str(row,"quantity"),str(row,"weightKg"),str(row,"lengthCm"),str(row,"widthCm"),str(row,"heightCm")));}
  var shipper=node.get("shipper");var preordered=node.get("preorderedFor");return new QuoteInput(ApiValues.uuid(str(node,"commandId")),ApiValues.uuid(str(node,"cartId")),str(node,"market"),str(node,"currency"),shipper==null||shipper.isNull()?null:address(shipper),address(node.get("destination")),parcels,node.has("serviceCode")&&!node.get("serviceCode").isNull()?str(node,"serviceCode"):null,str(node,"orderAmount"),node.has("deliveryMode")&&!node.get("deliveryMode").isNull()?str(node,"deliveryMode"):"IMMEDIATE",preordered==null||preordered.isNull()?null:parseInstant(str(node,"preorderedFor")));
 }


 private static Instant parseInstant(String value){try{return Instant.parse(value);}catch(java.time.format.DateTimeParseException invalid){throw ApiValues.invalid();}}

}
