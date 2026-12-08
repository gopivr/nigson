package com.nigson.integration.notification;

import java.time.Clock;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.transaction.PlatformTransactionManager;
import com.nigson.integration.platform.AuditWriter;
import com.nigson.integration.provider.WorkloadIdentity;
import io.micrometer.core.instrument.MeterRegistry;

/**
 * ADR-038 order and shipping emails. NIGSON_ORDER_EMAIL_ENABLED defaults false; when true every input is
 * required and there is no fallback transport. SES is reached only with the task role in dev/stage/prod.
 */
@Configuration(proxyBeanMethods=false)
@EnableScheduling
@ConditionalOnProperty(name="NIGSON_ORDER_EMAIL_ENABLED",havingValue="true")
public class OrderEmailConfiguration {
 static void prerequisites(Environment e){
  for(String key:List.of("NIGSON_SECURITY_ENABLED","NIGSON_EVENTS_ENABLED"))if(!e.getProperty(key,Boolean.class,false))throw new IllegalArgumentException("ORDER_EMAIL_PREREQUISITES_REQUIRED");
  long delay=e.getProperty("NIGSON_ORDER_EMAIL_WORKER_DELAY_MS",Long.class,15000L);if(delay<1000||delay>300000)throw new IllegalArgumentException("ORDER_EMAIL_WORKER_DELAY_INVALID");
 }
 @Bean OrderEmailStore orderEmailStore(JdbcTemplate jdbc,PlatformTransactionManager manager,AuditWriter audit,MeterRegistry metrics,Environment e){prerequisites(e);return new OrderEmailStore(jdbc,manager,audit,Clock.systemUTC(),metrics);}
 @Bean OrderEmailIntake orderEmailPendingIntake(OrderEmailStore store){return new OrderEmailIntake("order.pending.v1",store);}
 @Bean OrderEmailIntake orderEmailPaidIntake(OrderEmailStore store){return new OrderEmailIntake("order.paid.v1",store);}
 @Bean OrderEmailIntake orderEmailShipmentIntake(OrderEmailStore store){return new OrderEmailIntake("shipment.changed.v1",store);}
 @Bean OrderEmailCommerceClient orderEmailCommerceClient(Environment e){
  prerequisites(e);String env=e.getRequiredProperty("APP_ENV");
  var identity=new WorkloadIdentity(env,e.getRequiredProperty("NIGSON_OIDC_ISSUER"),e.getProperty("NIGSON_OIDC_JWKS",""),e.getRequiredProperty("NIGSON_INTEGRATION_WORKLOAD_SECRET"),e.getProperty("NIGSON_PRODUCT_PHASE",Integer.class,1),Clock.systemUTC());
  return new OrderEmailCommerceClient(env,e.getRequiredProperty("NIGSON_COMMERCE_BASE_URL"),identity::token);
 }
 @Bean(destroyMethod="close") SesTransactionalEmail orderEmailTransport(Environment e){prerequisites(e);return new SesTransactionalEmail(e.getRequiredProperty("APP_ENV"),e.getRequiredProperty("AWS_REGION"),e.getRequiredProperty("NIGSON_ORDER_EMAIL_FROM"),e.getProperty("NIGSON_ORDER_EMAIL_FROM_NAME","Nigson"),e.getProperty("NIGSON_SES_CONFIGURATION_SET",""));}
 @Bean OrderEmailTemplates orderEmailTemplates(Environment e){return new OrderEmailTemplates(e.getRequiredProperty("NIGSON_PUBLIC_SITE_URL"));}
 @Bean OrderEmailWorker orderEmailWorker(OrderEmailStore store,OrderEmailCommerceClient commerce,OrderEmailTemplates templates,SesTransactionalEmail email){return new OrderEmailWorker(store,commerce,templates,email,Clock.systemUTC());}
}
