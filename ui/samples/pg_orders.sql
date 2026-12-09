 WITH recent AS (
         SELECT o.id, o.customer_id, o.total
           FROM orders o
          WHERE o.created_at > (now() - '30 days'::interval)
        )
 SELECT c.name,
    count(r.id) AS orders,
    sum(r.total) AS revenue,
    x.region_name
   FROM ((customers c
     JOIN recent r ON ((r.customer_id = c.id)))
     LEFT JOIN ( SELECT reg.id, reg.name AS region_name
           FROM regions reg
          WHERE reg.active) x ON ((x.id = c.region_id)))
  WHERE (c.status = 'active'::text)
  GROUP BY c.name, x.region_name
 HAVING (count(r.id) > 2)
  ORDER BY (sum(r.total)) DESC
 LIMIT 100;
