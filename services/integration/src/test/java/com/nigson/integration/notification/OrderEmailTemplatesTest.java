package com.nigson.integration.notification;

import java.util.*;
import org.junit.jupiter.api.Test;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.Problem;
import static org.assertj.core.api.Assertions.*;

/** ADR-038 wording, escaping and strict API-122 parsing. */
class OrderEmailTemplatesTest {
 static final UUID ORDER=UUID.fromString("0192f0a0-0000-7000-8000-000000000001"),SHIPMENT=UUID.fromString("0192f0a0-0000-7000-8000-000000000002");
 static String json(String method,String payment,boolean guest,String tracking,String shipmentStatus){
  String t=tracking==null?"null":"\""+tracking+"\"";
  return "{\"orderId\":\""+ORDER+"\",\"orderNumber\":\"NIG_0192f0a000007000800000000000abcd\",\"recipient\":{\"partyId\":\"0192f0a0-0000-7000-8000-000000000009\",\"email\":\"ada@synthetic.invalid\",\"displayName\":\"Ada <b>Obi</b>\",\"guest\":"+guest+"},"
   +"\"status\":\"PROCESSING\",\"paymentMethod\":\""+method+"\",\"paymentStatus\":\""+payment+"\",\"subtotal\":\"12500.00\",\"discountTotal\":\"500.00\",\"deliveryTotal\":\"1500.00\",\"total\":\"13500.00\",\"currency\":\"NGN\",\"deliveryArea\":\"Ikeja, Lagos\","
   +"\"lines\":[{\"name\":\"Rice & Beans <Special>\",\"quantity\":\"2\",\"unit\":\"EACH\",\"lineTotal\":\"12500.00\"}],"
   +"\"shipments\":"+(shipmentStatus==null?"[]":"[{\"shipmentId\":\""+SHIPMENT+"\",\"status\":\""+shipmentStatus+"\",\"trackingUrl\":"+t+"}]")+",\"trackingUrl\":"+(shipmentStatus==null?"null":t)+"}";
 }
 static OrderEmailValues.Context context(String method,String payment,boolean guest,String tracking,String shipmentStatus){return OrderEmailValues.context(EventCodec.JSON.readTree(json(method,payment,guest,tracking,shipmentStatus)),ORDER);}
 final OrderEmailTemplates templates=new OrderEmailTemplates("https://nigson.com");

 @Test void cashOnDeliveryReceiptAsksForCashAndEscapesEveryValue(){
  var m=templates.render(OrderEmailValues.Kind.ORDER_RECEIVED,context("CASH_ON_DELIVERY","UNPAID",false,null,null),null);
  assertThat(m.subject()).isEqualTo("We've received your order NIG_0192f0a000007000800000000000abcd");
  assertThat(m.text()).contains("Hi Ada,").contains("Please have ₦13,500.00 ready").contains("Rice & Beans <Special> x 2: ₦12,500.00").contains("Discount: -₦500.00").contains("Delivering to: Ikeja, Lagos").contains("https://nigson.com/account/orders/"+ORDER).contains("https://nigson.com/contact");
  assertThat(m.html()).contains("Rice &amp; Beans &lt;Special&gt;").doesNotContain("<Special>").doesNotContain("<b>Obi").contains("href=\"https://nigson.com/account/orders/"+ORDER+"\"");
 }
 @Test void paidConfirmationNamesTheAmountReceived(){
  var m=templates.render(OrderEmailValues.Kind.ORDER_PAID,context("ONLINE","PAID",false,null,null),null);
  assertThat(m.subject()).isEqualTo("Order NIG_0192f0a000007000800000000000abcd confirmed: payment received");
  assertThat(m.text()).contains("We've received your payment of ₦13,500.00").contains("Payment: Paid online");
 }
 @Test void shippingEmailCarriesTheCarrierTrackingLinkAndGuestsGetNoAccountLink(){
  String link="https://tracking.pandago.example/t/abc?x=1&y=2";
  var c=context("CASH_ON_DELIVERY","UNPAID",true,link,"SHIPPED");
  var m=templates.render(OrderEmailValues.Kind.ORDER_SHIPPED,c,c.shipment(SHIPMENT).orElseThrow().trackingUrl());
  assertThat(m.subject()).isEqualTo("Your Nigson order NIG_0192f0a000007000800000000000abcd is on its way");
  assertThat(m.text()).contains("Track your delivery: "+link).contains("have ₦13,500.00 ready for the rider").doesNotContain("/account/orders");
  assertThat(m.html()).contains("href=\"https://tracking.pandago.example/t/abc?x=1&amp;y=2\"").contains("Track your delivery").doesNotContain("/account/orders");
 }
 @Test void shippingWithoutTrackingPointsAccountsToMyOrders(){
  var m=templates.render(OrderEmailValues.Kind.ORDER_SHIPPED,context("ONLINE","PAID",false,null,"SHIPPED"),null);
  assertThat(m.text()).contains("hasn't shared a live tracking link").contains("My orders").doesNotContain("ready for the rider");
 }
 @Test void contextDriftUnsafeLinksAndWrongOrderAreRejected(){
  assertThatThrownBy(()->OrderEmailValues.context(EventCodec.JSON.readTree(json("ONLINE","PAID",false,null,null)),UUID.randomUUID())).isInstanceOf(Problem.Failure.class);
  assertThatThrownBy(()->context("ONLINE","PAID",false,"http://tracking.invalid/x","SHIPPED")).isInstanceOf(Problem.Failure.class);
  assertThatThrownBy(()->context("ONLINE","PAID",false,"https://user:pw@tracking.invalid/x","SHIPPED")).isInstanceOf(Problem.Failure.class);
  var extra=(tools.jackson.databind.node.ObjectNode)EventCodec.JSON.readTree(json("ONLINE","PAID",false,null,null));extra.put("phone","+2348000000000");
  assertThatThrownBy(()->OrderEmailValues.context(extra,ORDER)).isInstanceOf(Problem.Failure.class);
  assertThatThrownBy(()->context("BANK_TRANSFER","PAID",false,null,null)).isInstanceOf(Problem.Failure.class);
  assertThatThrownBy(()->new OrderEmailTemplates("http://nigson.com")).isInstanceOf(IllegalArgumentException.class);
 }
 /** Regression: real Commerce data (NIG_ order numbers, blank display name and unit) must not fail the email. */
 @Test void realCommerceValuesParse(){
  String raw=json("CASH_ON_DELIVERY","UNPAID",false,null,null).replace("\"Ada <b>Obi</b>\"","\"\"").replace("\"unit\":\"EACH\"","\"unit\":\"\"");
  var c=OrderEmailValues.context(EventCodec.JSON.readTree(raw),ORDER);
  assertThat(c.orderNumber()).isEqualTo("NIG_0192f0a000007000800000000000abcd");assertThat(c.displayName()).isNull();
  var m=templates.render(OrderEmailValues.Kind.ORDER_RECEIVED,c,null);
  assertThat(m.text()).startsWith("Hi there,").contains("Rice & Beans <Special> x 2: ");
  assertThatThrownBy(()->OrderEmailValues.context(EventCodec.JSON.readTree(raw.replace("NIG_0192f0a000007000800000000000abcd","NIG/1")),ORDER)).isInstanceOf(Problem.Failure.class);
 }
 @Test void formattingHelpers(){
  assertThat(OrderEmailTemplates.naira("1234567.50")).isEqualTo("₦1,234,567.50");
  assertThat(OrderEmailTemplates.firstName(null)).isEqualTo("there");assertThat(OrderEmailTemplates.firstName("  Chidi  Okafor ")).isEqualTo("Chidi");
  assertThat(OrderEmailTemplates.e("\"'<&>")).isEqualTo("&quot;&#39;&lt;&amp;&gt;");
 }
}
