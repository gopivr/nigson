package com.nigson.integration.notification;

/** Provider port for ADR-038 transactional email. Implementations never retry internally. */
public interface TransactionalEmail {
 /** The provider definitively did not accept the message, so a later attempt cannot duplicate it. */
 final class NotAccepted extends RuntimeException {
  public final String code;public final boolean retryable;
  public NotAccepted(String code,boolean retryable){super(code,null,false,false);this.code=code;this.retryable=retryable;}
 }
 /** Acceptance is uncertain: the caller must record UNKNOWN and never resend. */
 final class Uncertain extends RuntimeException {public Uncertain(){super("EMAIL_OUTCOME_UNKNOWN",null,false,false);}}
 /** Returns the provider message id after acceptance. */
 String send(String recipient,OrderEmailValues.Message message);
 String sender();
}
