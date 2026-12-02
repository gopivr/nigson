package com.nigson.experience.deployment;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nigson.experience.distributor.DistributorEntitlementHttpClient;
import com.nigson.experience.engagement.PurchaseProofClient;
import com.nigson.experience.lead.HttpQuoteSkuEligibilityClient;
import java.util.List;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

/** BP3 Commerce clients follow PrivateTarget: stage and prod may use HTTP to the private service port; other environments need HTTPS. */
class StageCommerceTargetsTest {
    private static final String PRIVATE = "http://commerce.svc.stage.nigson.internal:8081";
    private static final String ISSUER = "https://auth.stage.nigson.com/realms/nigson-stage";

    private static MockEnvironment env(String appEnv, String commerce, String issuer) {
        return new MockEnvironment().withProperty("APP_ENV", appEnv).withProperty("NIGSON_COMMERCE_PRIVATE_URL", commerce)
                .withProperty("NIGSON_OIDC_ISSUER", issuer)
                .withProperty("NIGSON_QUOTE_CATALOGUE_WORKLOAD_CLIENT_ID", "nigson-experience")
                .withProperty("NIGSON_QUOTE_CATALOGUE_WORKLOAD_CLIENT_SECRET", "s".repeat(40))
                .withProperty("NIGSON_DISTRIBUTOR_WORKLOAD_CLIENT_ID", "nigson-experience")
                .withProperty("NIGSON_DISTRIBUTOR_WORKLOAD_CLIENT_SECRET", "s".repeat(40))
                .withProperty("NIGSON_PURCHASE_PROOF_CLIENT_ID", "nigson-experience")
                .withProperty("NIGSON_PURCHASE_PROOF_CLIENT_SECRET", "s".repeat(40));
    }

    private static final List<Consumer<MockEnvironment>> CLIENTS = List.of(
            HttpQuoteSkuEligibilityClient::from, DistributorEntitlementHttpClient::from, PurchaseProofClient::from);

    @Test
    void stageAcceptsPlainHttpToThePrivateCommercePort() {
        for (var client : CLIENTS) assertThatCode(() -> client.accept(env("stage", PRIVATE, ISSUER))).doesNotThrowAnyException();
    }

    @Test
    void prodAcceptsPlainHttpToThePrivateCommercePort() {
        for (var client : CLIENTS)
            assertThatCode(() -> client.accept(env("prod", "http://commerce.svc.prod.nigson.internal:8081", "https://auth.nigson.com/realms/nigson-prod"))).doesNotThrowAnyException();
    }

    @Test
    void otherEnvironmentsStillRequireHttpsToCommerce() {
        for (var client : CLIENTS)
            assertThatThrownBy(() -> client.accept(env("qa", PRIVATE, ISSUER.replace("stage", "qa")))).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void stageStillRequiresAnHttpsTokenEndpoint() {
        for (var client : CLIENTS)
            assertThatThrownBy(() -> client.accept(env("stage", PRIVATE, ISSUER.replace("https:", "http:")))).isInstanceOf(IllegalArgumentException.class);
    }
}
