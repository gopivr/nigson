package com.nigson.commerce.session;
import com.nigson.shared.events.EventCodec;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class GuestContactTest {
 private static tools.jackson.databind.JsonNode json(String text){return EventCodec.JSON.readTree(text);}
 @Test void contactRequiresExactlyANameAndAPlausibleEmail(){
  var contact=GuestCheckoutService.contact(json("{\"displayName\":\"  Ada Obi \",\"email\":\"ada@example.com\"}"));
  assertThat(contact.displayName()).isEqualTo("Ada Obi");assertThat(contact.email()).isEqualTo("ada@example.com");
  assertThat(contact.toString()).doesNotContain("ada");
  for(String bad:new String[]{"{}","{\"displayName\":\"Ada\"}","{\"displayName\":\"Ada\",\"email\":\"not-an-email\"}","{\"displayName\":\"A\",\"email\":\"a@b.co\"}",
    "{\"displayName\":\"Ada\",\"email\":\"a@b.co\",\"phone\":\"080\"}","{\"displayName\":7,\"email\":\"a@b.co\"}","{\"displayName\":\"Ada\\u0000\",\"email\":\"a@b.co\"}","[]"})
   assertThatThrownBy(()->GuestCheckoutService.contact(json(bad))).as(bad).isNotNull();
 }
}
