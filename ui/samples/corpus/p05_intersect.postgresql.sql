 SELECT a.email
   FROM newsletter a
INTERSECT
 SELECT b.email
   FROM customers b
EXCEPT
 SELECT u.email
   FROM unsubscribed u;
