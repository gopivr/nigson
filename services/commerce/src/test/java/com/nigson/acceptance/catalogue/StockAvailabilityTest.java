package com.nigson.acceptance.catalogue;
import com.nigson.commerce.inventory.StockAvailability;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
class StockAvailabilityTest {
 @Test void classifiesThresholdBoundaryAndZero(){assertThat(stock("0").status()).isEqualTo("OUT_OF_STOCK");assertThat(stock("-1").availableQuantity()).isEqualTo("0");assertThat(stock("1").status()).isEqualTo("LOW_STOCK");assertThat(stock("10").status()).isEqualTo("LOW_STOCK");assertThat(stock("10.001").status()).isEqualTo("IN_STOCK");assertThat(stock("0.5").status()).isEqualTo("LOW_STOCK");}
 private StockAvailability.Stock stock(String qty){return StockAvailability.classify(new BigDecimal(qty),BigDecimal.TEN);}
}
