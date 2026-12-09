package com.nigson.commerce.fulfillment;

import com.nigson.shared.problem.Problem;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class PickupCodeTest {
    @Test void usesTheWholeShortOrderNumberWithoutSeparators() {
        assertThat(JdbcShipmentRepository.pickupCode("NIG-7KQ4-M9X2")).isEqualTo("NIG7KQ4M9X2");
        assertThat(JdbcShipmentRepository.pickupCode("nig-7kq4-m9x2")).isEqualTo("NIG7KQ4M9X2");
    }

    @Test void derivesABoundedOperatorSearchableCodeFromALegacyOrderNumber() {
        String orderNumber = "NIG_0123456789ABCDEF0123456789ABCDEF";
        String code = JdbcShipmentRepository.pickupCode(orderNumber);
        assertThat(code).isEqualTo("6789ABCDEF");
        assertThat(orderNumber).endsWith(code);
        assertThat(JdbcShipmentRepository.pickupCode("NIG_0123456789abcdef0123456789abcdef")).isEqualTo(code);
    }

    @Test void rejectsAReferenceTooShortToProduceAPickupCode() {
        assertThatThrownBy(() -> JdbcShipmentRepository.pickupCode("NIG_123"))
            .isInstanceOfSatisfying(Problem.Failure.class,
                failure -> assertThat(failure.getMessage()).isEqualTo("FULFILLMENT_RULE_VIOLATION"));
    }
}
