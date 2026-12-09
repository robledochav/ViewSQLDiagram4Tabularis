 SELECT date_trunc('month'::text, s.sold_at) AS month,
    p.category,
    sum(s.qty * s.price) AS revenue,
    string_agg(DISTINCT (p.name)::text, ', '::text ORDER BY (p.name)::text) AS products
   FROM (sales s
     JOIN products p USING (product_id))
  GROUP BY (date_trunc('month'::text, s.sold_at)), p.category
 HAVING (sum(s.qty) > 10);
