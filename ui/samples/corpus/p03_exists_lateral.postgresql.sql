 SELECT c.id,
    c.name,
    l.last_total,
    (SELECT count(*) AS count FROM orders o2 WHERE (o2.customer_id = c.id)) AS n_orders
   FROM (customers c
     LEFT JOIN LATERAL ( SELECT o.total AS last_total
           FROM orders o
          WHERE (o.customer_id = c.id)
          ORDER BY o.created_at DESC
         LIMIT 1) l ON (true))
  WHERE (EXISTS ( SELECT 1
           FROM payments p
          WHERE ((p.customer_id = c.id) AND (p.amount > (0)::numeric))));
