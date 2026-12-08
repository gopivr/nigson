package com.nigson.commerce.notification;
import java.util.*;
import java.math.RoundingMode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.problem.*;

public final class JdbcNotificationRepository implements NotificationRepository {
    private final JdbcTemplate jdbc;public JdbcNotificationRepository(JdbcTemplate jdbc){this.jdbc=jdbc;}
    static final String GUEST_ISSUER=com.nigson.shared.security.ActorAssertion.GUEST_ISSUER;
    /**
     * Accounts need a Keycloak-verified email. ADR-038: a guest party's receipt address was typed at checkout for
     * this order and is used only for that order's transactional messages, so it qualifies without verification.
     */
    public NotificationValues.Context context(UUID order){
        var rows=jdbc.query("SELECT o.id,o.order_number,p.id,p.email,p.display_name,p.identity_issuer=?,o.status,coalesce(o.carrier_snapshot->>'paymentMethod',''),o.payment_status,o.subtotal,o.discount_total,o.delivery_total,o.grand_total,o.currency_code,o.address_snapshot->>'city',o.address_snapshot->>'region' FROM commerce.sales_order o JOIN commerce.party p ON p.id=o.party_id WHERE o.id=? AND p.status='ACTIVE' AND p.email<>'' AND (p.email_verified=true OR p.identity_issuer=?)",(r,n)->new Object[]{r.getObject(1,UUID.class),r.getString(2),r.getObject(3,UUID.class),r.getString(4),r.getString(5),r.getBoolean(6),r.getString(7),r.getString(8),r.getString(9),money(r.getBigDecimal(10)),money(r.getBigDecimal(11)),money(r.getBigDecimal(12)),money(r.getBigDecimal(13)),r.getString(14).strip(),r.getString(15),r.getString(16)},GUEST_ISSUER,order,GUEST_ISSUER);
        if(rows.size()!=1)throw new Problem.Failure(ProblemCode.NOT_FOUND);var o=rows.getFirst();if(!"NGN".equals(o[13]))throw new Problem.Failure(ProblemCode.NOTIFICATION_RULE_VIOLATION);
        var lines=jdbc.query("SELECT product_name,quantity,unit,line_total FROM commerce.order_line WHERE order_id=? ORDER BY created_at,id LIMIT 101",(r,n)->new NotificationValues.Line(r.getString(1),r.getBigDecimal(2).stripTrailingZeros().toPlainString(),r.getString(3),money(r.getBigDecimal(4))),order);
        if(lines.size()>100)throw new Problem.Failure(ProblemCode.NOTIFICATION_RULE_VIOLATION);
        var shipments=jdbc.query("SELECT id,status,tracking_url FROM commerce.shipment WHERE order_id=? ORDER BY created_at,id LIMIT 21",(r,n)->new NotificationValues.Shipment(r.getObject(1,UUID.class),r.getString(2),NotificationValues.tracking(r.getString(3))),order);
        if(shipments.size()>20)throw new Problem.Failure(ProblemCode.NOTIFICATION_RULE_VIOLATION);
        String latest=jdbc.query("SELECT tracking_url FROM commerce.shipment WHERE order_id=? AND status IN ('SHIPPED','DELIVERED') ORDER BY dispatched_at DESC NULLS LAST,created_at DESC,id LIMIT 1",(r,n)->r.getString(1),order).stream().filter(Objects::nonNull).findFirst().orElse(null);
        String area=java.util.stream.Stream.of((String)o[14],(String)o[15]).filter(v->v!=null&&!v.isBlank()).map(String::strip).distinct().reduce((a,b)->a+", "+b).orElse(null);
        return new NotificationValues.Context((UUID)o[0],(String)o[1],new NotificationValues.Recipient((UUID)o[2],(String)o[3],(String)o[4],(Boolean)o[5]),(String)o[6],"CASH_ON_DELIVERY".equals(o[7])?"CASH_ON_DELIVERY":"ONLINE",(String)o[8],(String)o[9],(String)o[10],(String)o[11],(String)o[12],"NGN",area,lines,shipments,NotificationValues.tracking(latest));
    }
    private static String money(java.math.BigDecimal value){return value.setScale(2,RoundingMode.UNNECESSARY).toPlainString();}
    public void requireOrder(UUID order,boolean lock){if(lock&&!TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("LOCAL_TRANSACTION_REQUIRED");var rows=jdbc.query("SELECT id FROM commerce.sales_order WHERE id=?"+(lock?" FOR SHARE":""),(r,n)->r.getObject(1,UUID.class),order);if(rows.size()!=1)throw new Problem.Failure(ProblemCode.NOT_FOUND);}
    public boolean record(NotificationValues.Delivery delivery,String principal){
        if(!TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("LOCAL_TRANSACTION_REQUIRED");requireOrder(delivery.resourceId(),true);
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,"notification-job:"+delivery.jobId());
        var resources=jdbc.query("SELECT resource_id FROM commerce.idempotency_record WHERE principal_key=? AND operation IN ('API-133-OUTCOME-SENT','API-133-OUTCOME-FAILED','API-133-OUTCOME-SUPPRESSED','API-133-OUTCOME-UNKNOWN') AND request_key=? LIMIT 4",(r,n)->r.getObject(1,UUID.class),principal,delivery.jobId().toString());if(resources.stream().anyMatch(id->!id.equals(delivery.resourceId())))throw new Problem.Failure(ProblemCode.ACCESS_DENIED);
        String operation="API-133-OUTCOME-"+delivery.state(),key=delivery.jobId().toString(),hash=EventCodec.hash(EventCodec.JSON.valueToTree(delivery));UUID id=EventCodec.uuid7(java.time.Instant.now());
        int inserted=jdbc.update("INSERT INTO commerce.idempotency_record(id,created_by,updated_by,principal_key,operation,request_key,request_hash,state,response_status,response_body,resource_id,expires_at) VALUES (?,?,?,?,?,?,?,'SUCCEEDED',200,'{\"acknowledged\":true}'::jsonb,?,now()+interval '1 day') ON CONFLICT(principal_key,operation,request_key) DO NOTHING",id,principal,principal,principal,operation,key,hash,delivery.resourceId());
        if(inserted==1)return true;String existing=jdbc.queryForObject("SELECT request_hash FROM commerce.idempotency_record WHERE principal_key=? AND operation=? AND request_key=?",String.class,principal,operation,key);if(!hash.equals(existing))throw new Problem.Failure(ProblemCode.IDEMPOTENCY_HASH_MISMATCH);return false;
    }
}
