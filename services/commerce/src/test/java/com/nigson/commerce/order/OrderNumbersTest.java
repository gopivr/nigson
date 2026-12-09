package com.nigson.commerce.order;

import java.security.SecureRandom;
import java.util.HashSet;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class OrderNumbersTest {
    @Test void shortReadableFormat() {
        var random = new SecureRandom();var seen = new HashSet<String>();
        for (int i = 0; i < 10_000; i++) {
            String n = OrderNumbers.random(random);
            assertThat(n).hasSize(13).matches(OrderNumbers.FORMAT);
            assertThat(n.substring(4)).doesNotContainPattern("[01ILOU]");
            seen.add(n);
        }
        assertThat(seen).hasSizeGreaterThan(9_990);
    }

    @Test void skipsNumbersAlreadyTakenAndFailsClosedWhenExhausted() {
        var calls = new AtomicInteger();
        assertThat(OrderNumbers.next(n -> calls.incrementAndGet() < 3)).matches(OrderNumbers.FORMAT);
        assertThat(calls).hasValue(3);
        assertThatThrownBy(() -> OrderNumbers.next(n -> true)).hasMessage("ORDER_NUMBER_EXHAUSTED");
    }
}
