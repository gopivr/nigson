package com.nigson.commerce.security;
import com.nigson.shared.security.PrivateTarget;
import java.net.URI;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class PrivateTargetTest {
 @Test void onlyManagedEnvironmentsMayUsePlainHttpAndHttpsKeepsTheDefaultPort(){
  var http=URI.create("http://integration.svc.stage.nigson.internal:8083");
  for(String env:java.util.List.of("stage","prod")){assertThat(PrivateTarget.transport(env,http)).isTrue();assertThat(PrivateTarget.port(env,http)).isTrue();}
  for(String env:java.util.List.of("qa","dev"))assertThat(PrivateTarget.transport(env,http)).isFalse();
  var https=URI.create("https://integration.nigson.internal");
  assertThat(PrivateTarget.transport("prod",https)).isTrue();
  assertThat(PrivateTarget.port("prod",https)).isTrue();
  assertThat(PrivateTarget.port("prod",URI.create("https://integration.nigson.internal:8443"))).isFalse();
  assertThat(PrivateTarget.port("stage",URI.create("http://integration.svc.stage.nigson.internal"))).isFalse();
  assertThat(PrivateTarget.port("prod",URI.create("http://integration.svc.prod.nigson.internal"))).isFalse();
 }
}
