package com.nigson.integration.notification;

import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.*;

/**
 * ADR-038 approved transactional wording (revision {@link OrderEmailValues#TEMPLATE_REVISION}).
 * Static literal text with escaped values only; no template language, tracking pixels or marketing content.
 */
public final class OrderEmailTemplates {
 private final String site;
 public OrderEmailTemplates(String siteUrl){
  if(siteUrl==null||!siteUrl.matches("https://[A-Za-z0-9.-]+(:[0-9]{1,5})?"))throw new IllegalArgumentException("ORDER_EMAIL_SITE_URL_INVALID");
  site=siteUrl;
 }

 public OrderEmailValues.Message render(OrderEmailValues.Kind kind,OrderEmailValues.Context c,String trackingUrl){
  String n=c.orderNumber(),total=naira(c.total());boolean cod=c.paymentMethod().equals("CASH_ON_DELIVERY");
  String subject;List<String> intro=new ArrayList<>();String button=null,buttonUrl=null;List<String> next=new ArrayList<>();
  switch(kind){
   case ORDER_RECEIVED->{
    subject="We've received your order "+n;
    intro.add("Thank you for shopping with Nigson. We've received your order "+n+" and our team is getting it ready.");
    intro.add("You chose cash on delivery, so there's nothing to pay yet. Please have "+total+" ready when your order arrives.");
    next.add("We'll email you again with a tracking link as soon as your order leaves our store.");
   }
   case ORDER_PAID->{
    subject="Order "+n+" confirmed: payment received";
    intro.add("Thank you for shopping with Nigson. We've received your payment of "+total+" and your order "+n+" is confirmed.");
    next.add("Our team is now getting your order ready. We'll email you a tracking link as soon as it leaves our store.");
   }
   case ORDER_SHIPPED->{
    subject="Your Nigson order "+n+" is on its way";
    intro.add("Good news! Your order "+n+" has left our store and is on its way to you with our delivery partner.");
    if(trackingUrl!=null){intro.add("Follow your delivery live with the tracking link below.");button="Track your delivery";buttonUrl=trackingUrl;}
    else if(c.guest())intro.add("Our delivery partner hasn't shared a live tracking link for this delivery. If you need an update, contact us with your order number.");
    else intro.add("Our delivery partner hasn't shared a live tracking link for this delivery. You can check its status at any time under My orders.");
    if(cod&&!Set.of("PAID","PARTIALLY_REFUNDED","REFUNDED").contains(c.paymentStatus()))next.add("This is a cash on delivery order. Please have "+total+" ready for the rider.");
    next.add("Please make sure someone is available to receive the delivery.");
   }
   default->throw OrderEmailValues.violation();
  }
  String orderLink=c.guest()?null:site+"/account/orders/"+c.orderId();
  if(button==null&&orderLink!=null){button="View your order";buttonUrl=orderLink;}
  String greeting="Hi "+firstName(c.displayName())+",";
  return new OrderEmailValues.Message(subject,html(subject,greeting,intro,button,buttonUrl,c,next,trackingUrl,orderLink),text(greeting,intro,c,next,trackingUrl,orderLink));
 }

 private String text(String greeting,List<String> intro,OrderEmailValues.Context c,List<String> next,String trackingUrl,String orderLink){
  var b=new StringBuilder(greeting).append("\n\n");for(String p:intro)b.append(p).append("\n\n");
  if(trackingUrl!=null)b.append("Track your delivery: ").append(trackingUrl).append("\n\n");
  b.append("Order ").append(c.orderNumber()).append("\n");
  for(var l:c.lines())b.append("- ").append(l.name()).append(" x ").append(l.quantity()).append(unit(l.unit())).append(": ").append(naira(l.lineTotal())).append("\n");
  b.append("\nSubtotal: ").append(naira(c.subtotal())).append("\n");
  if(new BigDecimal(c.discountTotal()).signum()!=0)b.append("Discount: -").append(naira(new BigDecimal(c.discountTotal()).abs().toPlainString())).append("\n");
  b.append("Delivery: ").append(naira(c.deliveryTotal())).append("\n").append("Total: ").append(naira(c.total())).append("\n");
  b.append("Payment: ").append(payment(c)).append("\n");
  if(c.deliveryArea()!=null)b.append("Delivering to: ").append(c.deliveryArea()).append("\n");
  b.append("\n");for(String p:next)b.append(p).append("\n\n");
  if(orderLink!=null)b.append("View your order: ").append(orderLink).append("\n\n");
  b.append("Need help? Contact us at ").append(site).append("/contact and quote your order number ").append(c.orderNumber()).append(".\n\n");
  b.append("Thank you,\nThe Nigson team\n\n").append(footer(c.orderNumber())).append("\n");
  return b.toString();
 }

 private String html(String subject,String greeting,List<String> intro,String button,String buttonUrl,OrderEmailValues.Context c,List<String> next,String trackingUrl,String orderLink){
  var b=new StringBuilder("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>").append(e(subject)).append("</title></head>");
  b.append("<body style=\"margin:0;padding:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b\">");
  b.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:#f4f4f5;padding:24px 12px\"><tr><td align=\"center\">");
  b.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden\">");
  b.append("<tr><td style=\"background:#d71920;padding:20px 24px;color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:.5px\">NIGSON</td></tr>");
  b.append("<tr><td style=\"padding:24px;font-size:15px;line-height:1.55\">");
  b.append("<p style=\"margin:0 0 16px\">").append(e(greeting)).append("</p>");
  for(String p:intro)b.append("<p style=\"margin:0 0 16px\">").append(e(p)).append("</p>");
  if(button!=null)b.append("<p style=\"margin:24px 0\"><a href=\"").append(e(buttonUrl)).append("\" style=\"display:inline-block;background:#d71920;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:6px\">").append(e(button)).append("</a></p>");
  if(trackingUrl!=null)b.append("<p style=\"margin:0 0 16px;font-size:13px;color:#52525b\">If the button doesn't work, copy this link into your browser:<br><a href=\"").append(e(trackingUrl)).append("\" style=\"color:#d71920;word-break:break-all\">").append(e(trackingUrl)).append("</a></p>");
  b.append("<h2 style=\"font-size:16px;margin:24px 0 8px\">Order ").append(e(c.orderNumber())).append("</h2>");
  b.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"font-size:14px;border-collapse:collapse\">");
  for(var l:c.lines())b.append("<tr><td style=\"padding:8px 0;border-bottom:1px solid #e4e4e7\">").append(e(l.name())).append(" <span style=\"color:#71717a\">&times; ").append(e(l.quantity()+unit(l.unit()))).append("</span></td><td align=\"right\" style=\"padding:8px 0;border-bottom:1px solid #e4e4e7;white-space:nowrap\">").append(e(naira(l.lineTotal()))).append("</td></tr>");
  row(b,"Subtotal",naira(c.subtotal()),false);
  if(new BigDecimal(c.discountTotal()).signum()!=0)row(b,"Discount","-"+naira(new BigDecimal(c.discountTotal()).abs().toPlainString()),false);
  row(b,"Delivery",naira(c.deliveryTotal()),false);row(b,"Total",naira(c.total()),true);
  b.append("</table>");
  b.append("<p style=\"margin:16px 0 0;font-size:14px\"><strong>Payment:</strong> ").append(e(payment(c))).append("</p>");
  if(c.deliveryArea()!=null)b.append("<p style=\"margin:4px 0 0;font-size:14px\"><strong>Delivering to:</strong> ").append(e(c.deliveryArea())).append("</p>");
  b.append("<div style=\"margin-top:20px\">");for(String p:next)b.append("<p style=\"margin:0 0 12px\">").append(e(p)).append("</p>");b.append("</div>");
  if(orderLink!=null&&!orderLink.equals(buttonUrl))b.append("<p style=\"margin:0 0 12px\"><a href=\"").append(e(orderLink)).append("\" style=\"color:#d71920\">View your order</a></p>");
  b.append("<p style=\"margin:16px 0 0\">Need help? <a href=\"").append(e(site+"/contact")).append("\" style=\"color:#d71920\">Contact us</a> and quote your order number ").append(e(c.orderNumber())).append(".</p>");
  b.append("<p style=\"margin:16px 0 0\">Thank you,<br>The Nigson team</p>");
  b.append("</td></tr><tr><td style=\"padding:16px 24px;background:#fafafa;font-size:12px;color:#71717a;line-height:1.5\">").append(e(footer(c.orderNumber()))).append("</td></tr>");
  b.append("</table></td></tr></table></body></html>");
  return b.toString();
 }
 private static void row(StringBuilder b,String label,String value,boolean strong){String w=strong?"font-weight:bold;":"";b.append("<tr><td style=\"padding:6px 0;").append(w).append("\">").append(e(label)).append("</td><td align=\"right\" style=\"padding:6px 0;white-space:nowrap;").append(w).append("\">").append(e(value)).append("</td></tr>");}
 private static String footer(String number){return "This is a service email about your Nigson order "+number+". It was sent from an unmonitored address, so please don't reply to it.";}
 private static String payment(OrderEmailValues.Context c){if(c.paymentMethod().equals("CASH_ON_DELIVERY"))return Set.of("PAID","PARTIALLY_REFUNDED","REFUNDED").contains(c.paymentStatus())?"Cash on delivery (paid)":"Cash on delivery";return "PAID".equals(c.paymentStatus())?"Paid online":"Online payment";}
 private static String unit(String unit){return unit==null||unit.isBlank()||unit.equalsIgnoreCase("EACH")||unit.equalsIgnoreCase("EA")||unit.equalsIgnoreCase("UNIT")?"":" "+unit.toLowerCase(Locale.ROOT);}
 static String firstName(String name){if(name==null||name.isBlank())return "there";String first=name.strip().split("\\s+",2)[0];return first.length()>40?"there":first;}
 static String naira(String amount){var f=new DecimalFormat("#,##0.00",DecimalFormatSymbols.getInstance(Locale.ROOT));return "₦"+f.format(new BigDecimal(amount));}
 static String e(String v){var b=new StringBuilder(v.length()+16);v.codePoints().forEach(c->{switch(c){case '&'->b.append("&amp;");case '<'->b.append("&lt;");case '>'->b.append("&gt;");case '"'->b.append("&quot;");case '\''->b.append("&#39;");default->b.appendCodePoint(c);}});return b.toString();}
}
