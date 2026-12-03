package com.nigson.commerce.order;
import java.util.*;
import java.time.Clock;
import org.springframework.context.annotation.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import com.nigson.commerce.platform.*;
import com.nigson.commerce.pricing.*;
import com.nigson.commerce.cart.CartCheckout;
import com.nigson.commerce.inventory.StockLedger;
@Configuration(proxyBeanMethods=false)
public class OrderConfiguration {
 @Bean @org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(name="NIGSON_ORDER_CHECKOUT_ENABLED",havingValue="true")
 OrderCancellationWorker orderCancellationWorker(JdbcTemplate jdbc,PlatformTransactionManager manager,CheckoutPayments payments,StockLedger stock,CartCheckout carts,com.nigson.commerce.payment.PaymentRepository refunds,PlatformStore events,AuditWriter audit){return new OrderCancellationWorker(jdbc,manager,payments,stock,carts,refunds,events,audit,Clock.systemUTC());}

 @Bean OrderPolicy orderPolicy(@Value("${NIGSON_ORDER_CHECKOUT_ENABLED:false}")boolean enabled,@Value("${APP_ENV:local}")String environment,@Value("${NIGSON_ORDER_PAYMENT_MODE:}")String mode,@Value("${NIGSON_ORDER_MERCHANT_ACCOUNT:}")String account,@Value("${NIGSON_ORDER_STOCK_LOCATION_PRIORITY:}")String locations,@Value("${NIGSON_ORDER_RESERVATION_SECONDS:900}")int ttl){return new OrderPolicy(enabled,environment,mode,account,locations.isEmpty()?List.of():Arrays.stream(locations.split(",",-1)).map(com.nigson.shared.problem.ApiValues::uuid).toList(),ttl);}
 @Bean OrderAuthority orderAuthority(JdbcTemplate jdbc,PricingAuthority pricing){return new OrderAuthority(jdbc,pricing,Clock.systemUTC());}
 @Bean OrderRepository orderRepository(JdbcTemplate jdbc,CheckoutPricing pricing,CheckoutQuoteRepository quotes,StockLedger stock,CartCheckout carts,OrderPolicy policy,@Value("${NIGSON_PRODUCT_PHASE:1}")int phase){return new JdbcOrderRepository(jdbc,pricing,quotes,stock,carts,policy,Clock.systemUTC(),phase);}
 @Bean OrderLifecycle orderLifecycle(JdbcTemplate jdbc,OrderRepository repository,StockLedger stock,CartCheckout carts,AuditWriter audit,PlatformStore events,com.nigson.commerce.reward.RewardOperations rewards,io.micrometer.core.instrument.MeterRegistry metrics,OrderPolicy policy){return new JdbcOrderLifecycle(jdbc,repository,stock,carts,audit,events,rewards,Clock.systemUTC(),metrics,policy.reservationSeconds());}
 @Bean OrderService orderService(OrderRepository repository,OrderAuthority authority,CheckoutPayments payments,PlatformStore commands,AuditWriter audit,JdbcTemplate jdbc,PlatformTransactionManager manager,io.micrometer.core.instrument.MeterRegistry metrics){return new OrderService(repository,authority,payments,commands,audit,jdbc,manager,Clock.systemUTC(),metrics);}
 /** NIGSON_RETURN_WINDOW_DAYS (1-365): days after delivery a customer may request a return; unset keeps requests open. */
 @Bean ReturnService returnService(JdbcTemplate jdbc,PlatformTransactionManager manager,OrderAuthority orders,com.nigson.commerce.inventory.InventoryAuthority operations,PricingAuthority finance,StockLedger stock,com.nigson.commerce.payment.PaymentRepository refunds,com.nigson.commerce.payment.PaymentPolicy paymentPolicy,OrderPolicy binding,PlatformStore commands,AuditWriter audit,org.springframework.core.env.Environment env){String days=env.getProperty("NIGSON_RETURN_WINDOW_DAYS","").strip();Integer window;if(days.isEmpty())window=null;else if(!days.matches("[1-9][0-9]{0,2}"))throw new IllegalArgumentException("RETURN_WINDOW_INVALID");else window=Integer.valueOf(days);return new ReturnService(jdbc,manager,orders,operations,finance,stock,refunds,paymentPolicy,binding,commands,audit,Clock.systemUTC(),window);}
}
