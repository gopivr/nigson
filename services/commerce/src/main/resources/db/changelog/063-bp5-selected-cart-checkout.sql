-- A selected-line checkout consumes only the quoted lines and deliberately keeps
-- the cart active. The same cart can therefore be the source of later orders.
DROP INDEX commerce.sales_order_cart_id_uq;
