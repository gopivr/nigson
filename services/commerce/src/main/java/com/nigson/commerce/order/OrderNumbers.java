package com.nigson.commerce.order;

import java.security.SecureRandom;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/**
 * Customer-facing order numbers: {@code NIG-XXXX-XXXX}, 8 random characters from a 30-symbol
 * alphabet without 0/O, 1/I/L or U, so they read aloud unambiguously (about 6.6e11 values). Random rather than sequential so the
 * number does not disclose order volume. Uniqueness is enforced by sales_order_order_number_uq;
 * {@link #next} skips numbers that already exist.
 */
public final class OrderNumbers {
 static final String ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
 public static final Pattern FORMAT = Pattern.compile("NIG-[" + ALPHABET + "]{4}-[" + ALPHABET + "]{4}");
 private static final SecureRandom RANDOM = new SecureRandom();
 private OrderNumbers() {}

 static String random(SecureRandom random) {
  var b = new StringBuilder("NIG-");
  for (int i = 0; i < 8; i++) { if (i == 4) b.append('-'); b.append(ALPHABET.charAt(random.nextInt(ALPHABET.length()))); }
  return b.toString();
 }

 /** Returns an unused number; {@code taken} checks the database. */
 static String next(Predicate<String> taken) {
  for (int attempt = 0; attempt < 8; attempt++) { String candidate = random(RANDOM); if (!taken.test(candidate)) return candidate; }
  throw new IllegalStateException("ORDER_NUMBER_EXHAUSTED");
 }
}
