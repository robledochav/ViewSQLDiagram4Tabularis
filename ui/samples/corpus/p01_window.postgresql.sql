 SELECT o.customer_id,
    o.id,
    o.total,
    rank() OVER (PARTITION BY o.customer_id ORDER BY o.total DESC) AS rnk,
    sum(o.total) OVER w AS running
   FROM orders o
  WHERE (o.status = ANY (ARRAY['paid'::text, 'shipped'::text]))
  WINDOW w AS (PARTITION BY o.customer_id ORDER BY o.created_at);
