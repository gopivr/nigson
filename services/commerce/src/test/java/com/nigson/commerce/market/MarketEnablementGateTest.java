package com.nigson.commerce.market;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

/** Market enablement stays closed by default and in production; each opt-in is bound to its own environment. */
class MarketEnablementGateTest {
    @Test
    void closedUnlessExplicitlyEnabled() {
        for (String env : new String[] {"local", "test", "stage", "prod"})
            assertThat(MarketConfiguration.enablementAllowed(env, false, false)).isFalse();
    }

    @Test
    void stageFlagOpensOnlyStage() {
        assertThat(MarketConfiguration.enablementAllowed("stage", false, true)).isTrue();
        for (String env : new String[] {"local", "test", "dev", "qa", "prod"})
            assertThatThrownBy(() -> MarketConfiguration.enablementAllowed(env, false, true))
                    .hasMessage("STAGE_MARKET_ENABLEMENT_REQUIRES_STAGE_ENV");
    }

    @Test
    void localSyntheticSellingStaysLocalOnly() {
        assertThat(MarketConfiguration.enablementAllowed("local", true, false)).isTrue();
        for (String env : new String[] {"stage", "prod"})
            assertThatThrownBy(() -> MarketConfiguration.enablementAllowed(env, true, false))
                    .hasMessage("LOCAL_SYNTHETIC_SELLING_REQUIRES_LOCAL_ENV");
    }
}
