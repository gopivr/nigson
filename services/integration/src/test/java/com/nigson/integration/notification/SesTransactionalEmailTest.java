package com.nigson.integration.notification;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

/** The SES transport fails closed on configuration and never exists in local/test (no mock fallback). */
class SesTransactionalEmailTest {
 @Test void configurationFailsClosed(){
  assertThatThrownBy(()->new SesTransactionalEmail("local","eu-west-1","no-reply@nigson.com","Nigson","")).hasMessage("SES_ENVIRONMENT_INVALID");
  assertThatThrownBy(()->new SesTransactionalEmail("test","eu-west-1","no-reply@nigson.com","Nigson","")).hasMessage("SES_ENVIRONMENT_INVALID");
  assertThatThrownBy(()->new SesTransactionalEmail("stage","","no-reply@nigson.com","Nigson","")).hasMessage("SES_REGION_INVALID");
  assertThatThrownBy(()->new SesTransactionalEmail("stage","eu-west-1","Nigson <no-reply@nigson.com>","Nigson","")).hasMessage("SES_SENDER_INVALID");
  assertThatThrownBy(()->new SesTransactionalEmail("stage","eu-west-1","no-reply@example.com","Nigson","")).hasMessage("SES_SENDER_INVALID");
  assertThatThrownBy(()->new SesTransactionalEmail("stage","eu-west-1","no-reply@nigson.com","Nigson\"<x>","")).hasMessage("SES_SENDER_NAME_INVALID");
  assertThatThrownBy(()->new SesTransactionalEmail("stage","eu-west-1","no-reply@nigson.com","Nigson","bad set")).hasMessage("SES_CONFIGURATION_SET_INVALID");
  try(var ses=new SesTransactionalEmail("stage","eu-west-1","no-reply@nigson.com","Nigson","nigson-stage-transactional")){assertThat(ses.sender()).isEqualTo("no-reply@nigson.com");}
 }
 @Test void invalidMessagesAreRefusedBeforeAnyRequest(){
  try(var ses=new SesTransactionalEmail("stage","eu-west-1","no-reply@nigson.com","Nigson","")){
   assertThatThrownBy(()->ses.send("ada@synthetic.invalid",new OrderEmailValues.Message("Bad\r\nBcc: x@y.z","<p>x</p>","x"))).isInstanceOfSatisfying(TransactionalEmail.NotAccepted.class,f->assertThat(f.retryable).isFalse());
  }
 }
}
