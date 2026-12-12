package com.nigson.commerce.backoffice;

import java.util.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;
import com.nigson.commerce.platform.AuditWriter;
import com.nigson.commerce.security.CommerceAuthority;
import com.nigson.shared.events.EventCodec;
import com.nigson.shared.observability.WireContext;
import com.nigson.shared.problem.*;
import com.nigson.shared.security.ActorAssertion;

@RestController
@ConditionalOnProperty(name="NIGSON_SECURITY_ENABLED", havingValue="true")
public final class AdminCustomerStatusController {
    private final JdbcTemplate jdbc;
    private final CommerceAuthority authority;
    private final AuditWriter audit;
    private final TransactionTemplate tx;

    public AdminCustomerStatusController(JdbcTemplate jdbc, CommerceAuthority authority, AuditWriter audit, PlatformTransactionManager manager) {
        this.jdbc=jdbc; this.authority=authority; this.audit=audit; this.tx=new TransactionTemplate(manager);
        this.tx.setTimeout(3);
    }

    private ActorAssertion.Actor actor() {
        var auth=SecurityContextHolder.getContext().getAuthentication();
        if(auth==null||!(auth.getPrincipal() instanceof ActorAssertion.Actor a)) throw new Problem.Failure(ProblemCode.AUTH_REQUIRED);
        authority.requireRole(a,"ADMIN");
        return a;
    }
    private String header(HttpServletRequest r,String name){var values=Collections.list(r.getHeaders(name));if(values.size()!=1)throw ApiValues.invalid();return values.getFirst();}
    private UUID correlation(){var wire=WireContext.current();return wire==null?WireContext.correlation(null):wire.correlationId;}

    @PostMapping(value="/api/v1/staff/customers/{id}/status", consumes="application/json", produces="application/json")
    public ResponseEntity<?> update(HttpServletRequest request,@PathVariable String id,@RequestBody JsonNode input) {
        var admin=actor();
        if(input==null||!input.isObject()||!input.propertyNames().equals(Set.of("status"))||!Set.of("ACTIVE","SUSPENDED").contains(input.path("status").asString())) throw ApiValues.invalid();
        var party=ApiValues.uuid(id); var status=input.path("status").asString(); var key=ApiValues.idempotencyKey(header(request,"Idempotency-Key")); var expected=ApiValues.version(header(request,"If-Match"));
        var result=tx.execute(s->{
            var rows=jdbc.queryForList("SELECT status,version FROM commerce.party WHERE id=? FOR UPDATE",party);
            if(rows.size()!=1)throw new Problem.Failure(ProblemCode.NOT_FOUND);
            var before=rows.getFirst(); if(((Number)before.get("version")).longValue()!=expected)throw new Problem.Failure(ProblemCode.VERSION_MISMATCH);
            if(!Set.of("ACTIVE","SUSPENDED").contains(before.get("status")))throw new Problem.Failure(ProblemCode.BUSINESS_RULE_VIOLATION);
            if(jdbc.update("UPDATE commerce.party SET status=?,version=version+1,updated_at=now(),updated_by=? WHERE id=? AND version=?",status,admin.party().toString(),party,expected)!=1)throw new Problem.Failure(ProblemCode.VERSION_MISMATCH);
            var correlation=correlation(); audit.append(admin.party().toString(),AuditValues.ActorKind.USER,AuditValues.Action.PROFILE_UPDATE,AuditValues.Resource.PARTY,party,correlation,AuditValues.Reason.OPERATOR_REQUEST,Map.of("status",before.get("status"),"version",expected),Map.of("status",status,"version",expected+1,"requestKey",key),null);
            return Map.of("id",party,"status",status,"version",expected+1);
        });
        return ResponseEntity.ok(result);
    }

    @GetMapping(value="/api/v1/staff/customers/{id}/status", produces="application/json")
    public ResponseEntity<?> current(@PathVariable String id) {
        actor();
        var party=ApiValues.uuid(id);
        var rows=jdbc.queryForList("SELECT id,status,version FROM commerce.party WHERE id=?",party);
        if(rows.size()!=1)throw new Problem.Failure(ProblemCode.NOT_FOUND);
        var row=rows.getFirst();
        return ResponseEntity.ok(Map.of("id",row.get("id"),"status",row.get("status"),"version",row.get("version")));
    }

    @GetMapping(value="/api/v1/staff/customers/roles", produces="application/json")
    public ResponseEntity<?> roles() {
        actor();
        var rows=jdbc.query("SELECT p.id,coalesce(string_agg(DISTINCT e.partner_type,',' ORDER BY e.partner_type),'CUSTOMER') AS role FROM commerce.party p LEFT JOIN commerce.organization_membership m ON m.party_id=p.id AND m.status='ACTIVE' LEFT JOIN commerce.organization o ON o.id=m.organization_id AND o.status='ACTIVE' LEFT JOIN commerce.account_entitlement e ON e.organization_id=o.id AND e.status='ACTIVE' GROUP BY p.id",(r,n)->Map.of("id",r.getObject("id",UUID.class),"role",r.getString("role")));
        return ResponseEntity.ok(rows);
    }
}
