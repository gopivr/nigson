package com.nigson.integration.notification;

import java.time.Duration;
import java.util.*;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.core.client.config.ClientOverrideConfiguration;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.awscore.retry.AwsRetryStrategy;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.sesv2.SesV2Client;
import software.amazon.awssdk.services.sesv2.model.*;

/**
 * Amazon SES v2 SendEmail with the Integration task role (ADR-038). No SMTP password, no SDK retries:
 * a request the service did not definitively reject is UNKNOWN. Region and identity come from deployment
 * configuration; there is no local or mock endpoint.
 */
public final class SesTransactionalEmail implements TransactionalEmail, AutoCloseable {
 private final SesV2Client client;private final String from,fromHeader,configurationSet;
 public SesTransactionalEmail(String environment,String region,String from,String fromName,String configurationSet){
  if(!Set.of("dev","stage","prod").contains(environment))throw new IllegalArgumentException("SES_ENVIRONMENT_INVALID");
  if(region==null||!region.matches("[a-z]{2}(-[a-z]+)+-[0-9]"))throw new IllegalArgumentException("SES_REGION_INVALID");
  if(from==null||!from.matches("[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+")||from.toLowerCase(Locale.ROOT).matches(".*@(example|localhost|invalid|test)\\b.*"))throw new IllegalArgumentException("SES_SENDER_INVALID");
  if(fromName==null||!fromName.matches("[A-Za-z0-9 .&'-]{1,60}"))throw new IllegalArgumentException("SES_SENDER_NAME_INVALID");
  if(configurationSet!=null&&!configurationSet.isEmpty()&&!configurationSet.matches("[A-Za-z0-9_-]{1,64}"))throw new IllegalArgumentException("SES_CONFIGURATION_SET_INVALID");
  this.from=from;this.fromHeader="\""+fromName+"\" <"+from+">";this.configurationSet=configurationSet==null||configurationSet.isEmpty()?null:configurationSet;
  client=SesV2Client.builder().region(Region.of(region)).credentialsProvider(DefaultCredentialsProvider.builder().build()).overrideConfiguration(ClientOverrideConfiguration.builder().retryStrategy(AwsRetryStrategy.doNotRetry()).apiCallTimeout(Duration.ofSeconds(10)).apiCallAttemptTimeout(Duration.ofSeconds(8)).build()).build();
 }
 public String sender(){return from;}
 public String send(String recipient,OrderEmailValues.Message message){
  if(TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("PROVIDER_CALL_INSIDE_TRANSACTION");
  if(recipient==null||recipient.length()>254||message==null||message.subject().length()>200||message.subject().contains("\r")||message.subject().contains("\n")||message.html().length()>200_000||message.text().length()>100_000)throw new NotAccepted("EMAIL_INVALID",false);
  var content=EmailContent.builder().simple(Message.builder().subject(Content.builder().data(message.subject()).charset("UTF-8").build()).body(Body.builder().html(Content.builder().data(message.html()).charset("UTF-8").build()).text(Content.builder().data(message.text()).charset("UTF-8").build()).build()).build()).build();
  var request=SendEmailRequest.builder().fromEmailAddress(fromHeader).destination(Destination.builder().toAddresses(recipient).build()).content(content);
  if(configurationSet!=null)request.configurationSetName(configurationSet);
  SendEmailResponse response;
  try{response=client.sendEmail(request.build());}
  catch(MessageRejectedException|BadRequestException|NotFoundException rejected){throw new NotAccepted("EMAIL_REJECTED",false);}
  catch(MailFromDomainNotVerifiedException|AccountSuspendedException|SendingPausedException paused){throw new NotAccepted("EMAIL_SENDING_PAUSED",true);}
  catch(TooManyRequestsException|LimitExceededException throttled){throw new NotAccepted("EMAIL_THROTTLED",true);}
  catch(SesV2Exception service){if(service.statusCode()==403)throw new NotAccepted("EMAIL_NOT_AUTHORIZED",true);if(service.statusCode()>=400&&service.statusCode()<500)throw new NotAccepted("EMAIL_REJECTED",false);throw new Uncertain();}
  catch(SdkClientException client){if(client.getMessage()!=null&&client.getMessage().contains("Unable to load credentials"))throw new NotAccepted("EMAIL_CREDENTIALS_UNAVAILABLE",true);throw new Uncertain();}
  catch(RuntimeException other){throw new Uncertain();}
  String id=response.messageId();if(id==null||!id.matches("[A-Za-z0-9][A-Za-z0-9:_-]{0,159}"))throw new Uncertain();return id;
 }
 @Override public void close(){client.close();}
}
