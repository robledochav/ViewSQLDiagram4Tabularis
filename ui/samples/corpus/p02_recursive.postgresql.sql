 WITH RECURSIVE tree AS (
         SELECT c.id, c.parent_id, c.name, 0 AS depth
           FROM categories c
          WHERE (c.parent_id IS NULL)
        UNION ALL
         SELECT c.id, c.parent_id, c.name, (t.depth + 1)
           FROM (categories c
             JOIN tree t ON ((c.parent_id = t.id)))
        )
 SELECT tree.id, tree.name, tree.depth
   FROM tree;
