package com.nigson.integration.notification;

import java.net.URI;
import java.util.*;
import tools.jackson.databind.JsonNode;
import com.nigson.shared.problem.*;

/** ADR-038 transactional order email values. Recipient data lives only in memory for one attempt. */
public final class OrderEmailValues {
 private OrderEmailValues(){}
 public enum Kind { ORDER_RECEIVED,ORDER_PAID,ORDER_SHIPPED }
 public static final String TEMPLATE_REVISION="2026-12-08";
 public record Line(String name,String quantity,String unit,String lineTotal){@Override public String toString(){return "OrderEmailLine[protected]";}}
 public record Shipment(UUID shipmentId,String status,String trackingUrl){}
 public record Context(UUID orderId,String orderNumber,UUID partyId,String email,String displayName,boolean guest,String status,String paymentMethod,String paymentStatus,String subtotal,String discountTotal,String deliveryTotal,String total,String deliveryArea,List<Line> lines,List<Shipment> shipments){
  public Context{lines=List.copyOf(lines);shipments=List.copyOf(shipments);}
  public Optional<Shipment> shipment(UUID id){return shipments.stream().filter(s->s.shipmentId().equals(id)).findFirst();}
  @Override public String toString(){return "OrderEmailContext[protected]";}
 }
 public record Message(String subject,String html,String text){@Override public String toString(){return "OrderEmailMessage[protected]";}}

 private static final Set<String> ORDER_STATES=Set.of("PENDING","PAID","PROCESSING","SHIPPED","DELIVERED","CANCELLED","PAYMENT_HOLD","REFUNDING","REFUNDED");
 private static final Set<String> PAYMENT_STATES=Set.of("UNPAID","PENDING","PAID","PARTIALLY_REFUNDED","REFUNDED","FAILED");
 private static final Set<String> SHIPMENT_STATES=Set.of("CREATED","READY","SHIPPED","DELIVERED","CANCELLED","EXCEPTION");
 private static final String MONEY="-?\\d{1,15}\\.\\d{2}";

 /** Strict closed parse of Commerce API-122; any drift is a rule violation, never a partial email. */
 public static Context context(JsonNode n,UUID expected){
  if(n==null||!n.isObject()||!n.propertyNames().equals(Set.of("orderId","orderNumber","recipient","status","paymentMethod","paymentStatus","subtotal","discountTotal","deliveryTotal","total","currency","deliveryArea","lines","shipments","trackingUrl")))throw violation();
  UUID order=ApiValues.uuid(text(n,"orderId",36));if(!order.equals(expected))throw violation();
  var r=n.path("recipient");if(!r.isObject()||!r.propertyNames().equals(Set.of("partyId","email","displayName","guest"))||!r.path("guest").isBoolean())throw violation();
  String email=text(r,"email",254);if(!email.matches("[^\\s@<>\",;]{1,64}@[^\\s@<>\",;]+\\.[^\\s@<>\",;]{2,}"))throw violation();
  String name=r.path("displayName").isNull()?null:blankable(r,"displayName",160);if(name!=null&&name.isBlank())name=null;
  String number=text(n,"orderNumber",40);if(!number.matches("[A-Za-z0-9_-]{1,40}"))throw violation();
  String status=text(n,"status",30),method=text(n,"paymentMethod",30),payment=text(n,"paymentStatus",30);
  if(!ORDER_STATES.contains(status)||!Set.of("ONLINE","CASH_ON_DELIVERY").contains(method)||!PAYMENT_STATES.contains(payment)||!"NGN".equals(text(n,"currency",3)))throw violation();
  for(String m:List.of("subtotal","discountTotal","deliveryTotal","total"))if(!text(n,m,20).matches(MONEY))throw violation();
  String area=n.path("deliveryArea").isNull()?null:text(n,"deliveryArea",200);
  var lines=new ArrayList<Line>();var ls=n.path("lines");if(!ls.isArray()||ls.size()>100)throw violation();
  for(var l:ls){if(!l.isObject()||!l.propertyNames().equals(Set.of("name","quantity","unit","lineTotal")))throw violation();var line=new Line(text(l,"name",200),text(l,"quantity",24),blankable(l,"unit",20),text(l,"lineTotal",20));if(!line.quantity().matches("\\d{1,17}(\\.\\d{1,3})?")||!line.lineTotal().matches(MONEY))throw violation();lines.add(line);}
  var shipments=new ArrayList<Shipment>();var ss=n.path("shipments");if(!ss.isArray()||ss.size()>20)throw violation();
  for(var s:ss){if(!s.isObject()||!s.propertyNames().equals(Set.of("shipmentId","status","trackingUrl")))throw violation();String st=text(s,"status",20);if(!SHIPMENT_STATES.contains(st))throw violation();shipments.add(new Shipment(ApiValues.uuid(text(s,"shipmentId",36)),st,s.path("trackingUrl").isNull()?null:tracking(text(s,"trackingUrl",1000))));}
  if(!n.path("trackingUrl").isNull())tracking(text(n,"trackingUrl",1000));
  return new Context(order,number,ApiValues.uuid(text(r,"partyId",36)),email,name,r.path("guest").asBoolean(),status,method,payment,text(n,"subtotal",20),text(n,"discountTotal",20),text(n,"deliveryTotal",20),text(n,"total",20),area,lines,shipments);
 }
 /** Only plain https links without credentials reach a customer's inbox. */
 public static String tracking(String value){try{URI uri=URI.create(value);if(!"https".equals(uri.getScheme())||uri.getHost()==null||uri.getUserInfo()!=null||uri.getFragment()!=null||uri.getPort()!=-1&&uri.getPort()!=443||value.codePoints().anyMatch(c->Character.isISOControl(c)||Character.isWhitespace(c)))throw violation();return value;}catch(IllegalArgumentException invalid){throw violation();}}
 private static String text(JsonNode n,String field,int max){String s=blankable(n,field,max);if(s.isEmpty())throw violation();return s;}
 /** Commerce stores some optional text as empty strings (e.g. a guest's display name before checkout, a unit). */
 private static String blankable(JsonNode n,String field,int max){var v=n.get(field);if(v==null||!v.isString())throw violation();String s=v.asString();if(s.length()>max||s.codePoints().anyMatch(c->Character.isISOControl(c)||Character.getType(c)==Character.FORMAT))throw violation();return s;}
 static Problem.Failure violation(){return new Problem.Failure(ProblemCode.NOTIFICATION_RULE_VIOLATION);}
}
