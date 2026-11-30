package com.nigson.commerce.security;
import com.nigson.shared.security.PrivateTarget;
import java.net.URI;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class PrivateTargetTest {
 @Test void onlyStagingMayUsePlainHttpAndHttpsKeepsTheDefaultPort(){
  var http=URI.create("http://integration.svc.stage.nigson.internal:8083");
  assertThat(PrivateTarget.transport("stage",http)).isTrue();
  assertThat(PrivateTarget.port("stage",http)).isTrue();
  for(String env:java.util.List.of("prod","qa","dev"))assertThat(PrivateTarget.transport(env,http)).isFalse();
  var https=URI.create("https://integration.nigson.internal");
  assertThat(PrivateTarget.transport("prod",https)).isTrue();
  assertThat(PrivateTarget.port("prod",https)).isTrue();
  assertThat(PrivateTarget.port("prod",URI.create("https://integration.nigson.internal:8443"))).isFalse();
  assertThat(PrivateTarget.port("stage",URI.create("http://integration.svc.stage.nigson.internal"))).isFalse();
 }
}
