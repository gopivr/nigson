package com.nigson.acceptance.configuration;

import com.nigson.commerce.platform.*;
import com.nigson.commerce.inventory.*;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.security.ActorAssertion;
import tools.jackson.databind.JsonNode;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** inventory.low-stock through API-135 drives the effective StockAvailability threshold. */
class LowStockSettingPersistenceTest {
    JdbcTemplate jdbc;OwnerConfiguration service;UUID admin;Clock clock=Clock.systemUTC();
    String issuer="https://identity.synthetic.invalid/realms/test";
    @BeforeEach void setup(){
        String url=System.getenv("NIGSON_TEST_JDBC_URL");Assumptions.assumeTrue(url!=null,"configuration-check supplies isolated PostgreSQL");
        if(!url.matches("jdbc:postgresql://127.0.0.1:[0-9]+/nigson"))throw new IllegalArgumentException("LOCAL_TEST_DB_REQUIRED");
        var ds=new DriverManagerDataSource(url+"?currentSchema=commerce","nigson_commerce_app","mock-commerce-runtime");jdbc=new JdbcTemplate(ds);
        var manager=new DataSourceTransactionManager(ds);var metrics=new SimpleMeterRegistry();admin=UUID.randomUUID();
        Assumptions.assumeTrue(jdbc.queryForObject("SELECT count(*) FROM commerce.feature_configuration WHERE key=?",Integer.class,LowStockPolicy.KEY)==0,"inventory.low-stock must be unset in the isolated database");
        jdbc.update("INSERT INTO commerce.party(id,created_by,updated_by,identity_issuer,identity_subject,email,display_name) VALUES (?,'test','test',?,?,?,'Synthetic configuration actor')",admin,issuer,admin.toString(),admin+"@example.invalid");
        jdbc.update("INSERT INTO commerce.staff_role_assignment(id,created_by,updated_by,party_id,role,granted_by) VALUES (?,'test','test',?,'ADMIN',?)",UUID.randomUUID(),admin,admin);
        service=new OwnerConfiguration(new JdbcConfigurationRepository(jdbc,clock),new PlatformStore(jdbc,manager,clock,metrics),new AuditWriter(jdbc,clock,metrics),clock,List.of(new LowStockPolicy()));
    }
    @AfterEach void clean(){if(jdbc!=null&&admin!=null){jdbc.update("DELETE FROM commerce.feature_configuration WHERE key=? AND created_by=?",LowStockPolicy.KEY,admin.toString());jdbc.update("DELETE FROM commerce.staff_role_assignment WHERE party_id=?",admin);jdbc.update("DELETE FROM commerce.party WHERE id=?",admin);}}
    ActorAssertion.Actor actor(){return new ActorAssertion.Actor(admin,issuer,admin.toString(),null,Set.of("ADMIN"),Set.of(),clock.instant());}
    JsonNode body(String threshold,boolean active){return EventCodec.JSON.valueToTree(Map.of("value",Map.of("schemaVersion",1,"threshold",threshold),"active",active,"reason","Raise low-stock alert level"));}
    StockAvailability.Threshold fresh(){return new StockAvailability(jdbc,null,BigDecimal.TEN).threshold();}
    @Test void settingOverridesTheDefaultAndInactiveRevertsToIt(){
        assertThat(fresh()).isEqualTo(new StockAvailability.Threshold("10",false,0));
        assertThat(service.put(actor(),LowStockPolicy.KEY,0,body("100",true),UUID.randomUUID().toString(),UUID.randomUUID()).version()).isEqualTo(1);
        assertThat(fresh()).isEqualTo(new StockAvailability.Threshold("100",true,1));
        assertThat(StockAvailability.classify(new BigDecimal("100"),new BigDecimal(fresh().threshold())).status()).isEqualTo("LOW_STOCK");
        service.put(actor(),LowStockPolicy.KEY,1,body("100",false),UUID.randomUUID().toString(),UUID.randomUUID());
        assertThat(fresh()).isEqualTo(new StockAvailability.Threshold("10",false,2));
        assertThatThrownBy(()->service.put(actor(),LowStockPolicy.KEY,2,body("-1",true),UUID.randomUUID().toString(),UUID.randomUUID())).hasMessage("VALIDATION_ERROR");
        assertThatThrownBy(()->service.put(actor(),LowStockPolicy.KEY,2,body("1e3",true),UUID.randomUUID().toString(),UUID.randomUUID())).hasMessage("VALIDATION_ERROR");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM commerce.feature_configuration WHERE key=?",Integer.class,LowStockPolicy.KEY)).isEqualTo(2);
    }
}
