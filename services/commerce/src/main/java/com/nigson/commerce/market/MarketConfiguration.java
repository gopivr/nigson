package com.nigson.commerce.market;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import java.time.Clock;
import com.nigson.commerce.platform.*;
import com.nigson.commerce.catalogue.CatalogueMarketChanges;
@Configuration(proxyBeanMethods=false)
public class MarketConfiguration {
 @Bean MarketEligibility marketEligibility(JdbcTemplate jdbc,@org.springframework.beans.factory.annotation.Value("${APP_ENV}")String environment){return new JdbcMarketEligibility(jdbc,Clock.systemUTC(),environment);}
 @Bean MarketService marketService(JdbcTemplate jdbc,CatalogueMarketChanges catalogue,PlatformStore commands,AuditWriter audit,org.springframework.transaction.PlatformTransactionManager manager,io.micrometer.core.instrument.MeterRegistry metrics,@org.springframework.beans.factory.annotation.Value("${NIGSON_MARKET_READ_BUDGET_PER_SECOND:1000}")int budget,@org.springframework.beans.factory.annotation.Value("${APP_ENV:local}")String environment,@org.springframework.beans.factory.annotation.Value("${NIGSON_LOCAL_SYNTHETIC_SELLING:false}")boolean localSynthetic,@org.springframework.beans.factory.annotation.Value("${NIGSON_STAGE_MARKET_ENABLEMENT:false}")boolean stageEnablement,@org.springframework.beans.factory.annotation.Value("${NIGSON_PROD_MARKET_ENABLEMENT:false}")boolean prodEnablement){var clock=Clock.systemUTC();
  return new MarketService(new JdbcMarketRepository(jdbc,clock,enablementAllowed(environment,localSynthetic,stageEnablement,prodEnablement)),new MarketAuthority(jdbc,clock),catalogue,commands,audit,clock,jdbc,manager,metrics,budget);}
 /**
  * Whether staff may enable a market whose tax, returns, retail book and NG destination drafts are complete.
  * Local synthetic selling (local only), explicit staging enablement (stage only) or explicit
  * production enablement (prod only). Each flag is refused outside its environment; the
  * same completeness checks apply, and the tax approval reference is stored and audited.
  */
 static boolean enablementAllowed(String environment,boolean localSynthetic,boolean stageEnablement,boolean prodEnablement){
  if(localSynthetic&&!"local".equals(environment))throw new IllegalArgumentException("LOCAL_SYNTHETIC_SELLING_REQUIRES_LOCAL_ENV");
  if(stageEnablement&&!"stage".equals(environment))throw new IllegalArgumentException("STAGE_MARKET_ENABLEMENT_REQUIRES_STAGE_ENV");
  if(prodEnablement&&!"prod".equals(environment))throw new IllegalArgumentException("PROD_MARKET_ENABLEMENT_REQUIRES_PROD_ENV");
  return localSynthetic||stageEnablement||prodEnablement;
 }
}
