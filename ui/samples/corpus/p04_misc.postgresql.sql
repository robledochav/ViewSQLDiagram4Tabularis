 SELECT DISTINCT ON (e.dept_id) e.dept_id,
    e.name,
    (e.salary)::numeric(10,2) AS salary,
    count(*) FILTER (WHERE (e.active = true)) OVER (PARTITION BY e.dept_id) AS active_n,
    COALESCE(d.name, 'none'::character varying) AS dept,
    to_char(e.hired, 'YYYY-MM'::text) AS hired_month,
    CASE WHEN (e.salary > (100000)::numeric) THEN 'high'::text ELSE 'normal'::text END AS band
   FROM (employees e
     FULL JOIN departments d ON ((d.id = e.dept_id)))
  ORDER BY e.dept_id, e.salary DESC;
