-- Rollback is valid only when no cart has produced more than one order.
CREATE UNIQUE INDEX sales_order_cart_id_uq ON commerce.sales_order (cart_id) WHERE cart_id IS NOT NULL;
