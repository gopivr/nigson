package com.nigson.commerce.inventory;

import java.math.BigDecimal;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class InventoryConfigurationTest {
    @Test
    void blankLocationPriorityUsesAllActiveLocations() {
        var stock = new InventoryConfiguration().stockAvailability(null, "", BigDecimal.TEN);

        assertThat(stock.locationPredicate()).isEqualTo("l.active");
    }

    @Test
    void configuredLocationPriorityRemainsRestricted() {
        var location = UUID.randomUUID();
        var stock = new InventoryConfiguration().stockAvailability(null, location.toString(), BigDecimal.TEN);

        assertThat(stock.locationPredicate()).isEqualTo("l.active AND l.id IN ('" + location + "'::uuid)");
    }
}
