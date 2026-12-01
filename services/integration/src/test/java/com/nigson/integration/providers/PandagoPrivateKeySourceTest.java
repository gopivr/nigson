package com.nigson.integration.providers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

/** The PandaGo key may be injected (ECS secret from SSM) or read from a file, never both. */
class PandagoPrivateKeySourceTest {
    static final String PEM = "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n";

    @Test
    void readsAnInjectedKey() {
        assertThat(PartnerConfiguration.privateKey(new MockEnvironment().withProperty("PANDAGO_PRIVATE_KEY", PEM))).isEqualTo(PEM);
    }

    @Test
    void readsAKeyFile() throws Exception {
        var file = Files.createTempFile("pandago", ".pem");
        Files.writeString(file, PEM);
        assertThat(PartnerConfiguration.privateKey(new MockEnvironment().withProperty("PANDAGO_PRIVATE_KEY_FILE", file.toString()))).isEqualTo(PEM);
        assertThatThrownBy(() -> PartnerConfiguration.privateKey(new MockEnvironment().withProperty("PANDAGO_PRIVATE_KEY", PEM).withProperty("PANDAGO_PRIVATE_KEY_FILE", file.toString())))
                .hasMessage("PANDAGO_PRIVATE_KEY_SOURCE_AMBIGUOUS");
        Files.delete(file);
    }

    @Test
    void failsClosedWithoutAKey() {
        assertThatThrownBy(() -> PartnerConfiguration.privateKey(new MockEnvironment())).isInstanceOf(IllegalStateException.class);
    }
}
