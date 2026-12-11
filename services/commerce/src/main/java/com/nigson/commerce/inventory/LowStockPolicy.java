package com.nigson.commerce.inventory;

import java.math.BigDecimal;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import com.nigson.commerce.platform.ConfigurationPolicy;
import com.nigson.shared.problem.ApiValues;

/**
 * API-135 key {@code inventory.low-stock}: {"schemaVersion":1,"threshold":"100"}. Available stock at
 * or below the threshold (and above zero) is LOW_STOCK on the storefront and in the admin report.
 * While the key is absent or its latest revision is inactive, NIGSON_LOW_STOCK_THRESHOLD applies.
 */
@Component
public class LowStockPolicy implements ConfigurationPolicy {
    public static final String KEY = "inventory.low-stock";
    public String key() { return KEY; }
    public static BigDecimal threshold(JsonNode value) {
        if (value == null || !value.isObject() || value.size() != 2 || !value.propertyNames().equals(Set.of("schemaVersion", "threshold"))) throw ApiValues.invalid();
        var version = value.get("schemaVersion");
        if (!version.isIntegralNumber() || !version.canConvertToInt() || version.asInt() != 1) throw ApiValues.invalid();
        var threshold = value.get("threshold");
        if (!threshold.isString() || !threshold.asString().matches("(0|[1-9][0-9]{0,16})(\\.[0-9]{1,3})?")) throw ApiValues.invalid();
        var result = new BigDecimal(threshold.asString());
        if (result.compareTo(InventoryValues.MAX) > 0) throw ApiValues.invalid();
        return result;
    }
    public void validate(JsonNode value) { threshold(value); }
    /** Advisory display threshold only: no stock, reservation or order state changes. */
    public void activate(JdbcTemplate jdbc, JsonNode value) { threshold(value); }
}
