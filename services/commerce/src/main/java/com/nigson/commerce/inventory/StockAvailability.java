package com.nigson.commerce.inventory;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.jdbc.core.JdbcTemplate;
import com.nigson.shared.problem.*;

/** Read-only advisory capacity. Checkout still locks and reserves the actual balance. */
public final class StockAvailability {
 public record Stock(String status,String availableQuantity,String lowStockThreshold){}
 /** Effective low-stock threshold: the active inventory.low-stock setting, else the deployment default. version is the setting's API-135 version (0 when never set). */
 public record Threshold(String threshold,boolean configured,long version){}
 private record Cached(BigDecimal low,Threshold view,long expires){}
 private static final long TTL=java.util.concurrent.TimeUnit.SECONDS.toNanos(30);
 private final JdbcTemplate jdbc;private final List<UUID> locations;private final BigDecimal low;private volatile Cached cached;
 public StockAvailability(JdbcTemplate jdbc,Collection<UUID> locations,BigDecimal low){if(low==null||low.signum()<0||low.scale()>3||low.compareTo(InventoryValues.MAX)>0||locations!=null&&(locations.size()>10||new HashSet<>(locations).size()!=locations.size()))throw new IllegalArgumentException("STOCK_AVAILABILITY_POLICY_INVALID");this.jdbc=jdbc;this.locations=locations==null?null:List.copyOf(locations);this.low=low;}
 // Stock status is driven by the actual on-hand quantity only (consistent with the admin view,
// where available > 0 means "In Stock"). A SKU is OUT_OF_STOCK only when nothing is left;
// pack size is a purchase multiple, not a stock-availability gate.
public static Stock classify(BigDecimal available,BigDecimal low){var qty=available.max(BigDecimal.ZERO);return new Stock(qty.compareTo(BigDecimal.ZERO)<=0?"OUT_OF_STOCK":qty.compareTo(low)<=0?"LOW_STOCK":"IN_STOCK",qty.stripTrailingZeros().toPlainString(),low.stripTrailingZeros().toPlainString());}
 /** Reads the latest setting at most every 30 seconds per task; a change applies everywhere within that window. */
 public Threshold threshold(){return current().view();}
 private BigDecimal low(){return current().low();}
 private Cached current(){var value=cached;long now=System.nanoTime();if(value!=null&&now-value.expires()<0)return value;
  var rows=jdbc.query("SELECT value::text,active,version FROM commerce.feature_configuration WHERE key=? ORDER BY revision DESC LIMIT 1",(r,n)->new Object[]{r.getString(1),r.getBoolean(2),r.getLong(3)},LowStockPolicy.KEY);
  BigDecimal effective=low;boolean configured=false;long version=0;
  if(!rows.isEmpty()){var row=rows.getFirst();version=(Long)row[2];if((Boolean)row[1]){effective=LowStockPolicy.threshold(com.nigson.shared.events.EventCodec.JSON.readTree((String)row[0]));configured=true;}}
  value=new Cached(effective,new Threshold(effective.stripTrailingZeros().toPlainString(),configured,version),now+TTL);cached=value;return value;}
 public Map<UUID,Stock> product(UUID product){return read("s.product_id",product);}
 /** Stock for every active SKU of the given products in one read (list pages). */
 public Map<UUID,Stock> products(Collection<UUID> products){
  if(products.isEmpty())return Map.of();String scope=locations==null?"l.active":"l.active AND l.id=ANY(?::uuid[])";
  String sql="SELECT s.id,COALESCE(MAX(CASE WHEN "+scope+" THEN GREATEST(0,b.on_hand-b.reserved-b.allocated) ELSE 0 END),0) FROM commerce.sku s LEFT JOIN commerce.inventory_balance b ON b.sku_id=s.id LEFT JOIN commerce.stock_location l ON l.id=b.location_id WHERE s.product_id=ANY(?::uuid[]) AND s.active AND s.deleted_at IS NULL GROUP BY s.id";
  var result=new HashMap<UUID,Stock>();jdbc.query(sql,p->{int index=1;if(locations!=null)p.setArray(index++,p.getConnection().createArrayOf("uuid",locations.toArray()));p.setArray(index,p.getConnection().createArrayOf("uuid",products.toArray()));},(org.springframework.jdbc.core.RowCallbackHandler)r->result.put(r.getObject(1,UUID.class),classify(r.getBigDecimal(2),low())));return result;}
 public Stock sku(UUID sku){return read("s.id",sku).getOrDefault(sku,classify(BigDecimal.ZERO,low()));}
 public String locationPredicate(){return locations==null?"l.active":locations.isEmpty()?"FALSE":"l.active AND l.id IN ("+String.join(",",locations.stream().map(id->"'"+id+"'::uuid").toList())+")";}
 private Map<UUID,Stock> read(String column,UUID id){String scope=locations==null?"l.active":"l.active AND l.id=ANY(?::uuid[])";String sql="SELECT s.id,s.pack_size,COALESCE(MAX(CASE WHEN "+scope+" THEN GREATEST(0,b.on_hand-b.reserved-b.allocated) ELSE 0 END),0) FROM commerce.sku s LEFT JOIN commerce.inventory_balance b ON b.sku_id=s.id LEFT JOIN commerce.stock_location l ON l.id=b.location_id WHERE "+column+"=? AND s.active AND s.deleted_at IS NULL GROUP BY s.id,s.pack_size ORDER BY s.id LIMIT 101";
  var result=new LinkedHashMap<UUID,Stock>();jdbc.query(sql,p->{int index=1;if(locations!=null)p.setArray(index++,p.getConnection().createArrayOf("uuid",locations.toArray()));p.setObject(index,id);},(org.springframework.jdbc.core.RowCallbackHandler)r->result.put(r.getObject(1,UUID.class),classify(r.getBigDecimal(3),low())));if(result.size()>100)throw new Problem.Failure(ProblemCode.CATALOGUE_RULE_VIOLATION);return result;}
 public void require(UUID sku,BigDecimal quantity){Stock stock=sku(sku);if("OUT_OF_STOCK".equals(stock.status())||quantity.compareTo(new BigDecimal(stock.availableQuantity()))>0)throw new Problem.Failure(ProblemCode.CART_RULE_VIOLATION);}
}
