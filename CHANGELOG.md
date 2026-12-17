# Changelog

## 1.2.6 (2026-12-17)

- Explorer: right-click a view and pick **View SQL Diagram** to open its diagram straight away, without loading its rows. Uses the new `explorer.view.context-menu.items` slot from Tabularis 0.37.0 (added for issue TabularisDB/tabularis#1813). The menu closes when the diagram closes. On older Tabularis versions the item does not appear and everything else works as before.
- Renamed View Diagram to **ViewSQLDiagram4Tabularis** in the manifest description, README, NOTICE, the diagram window title, source headers and the bundle banner. The plugin id (`viewsqldiagram4tabularis`), executable and zip names stay as they are, so updates and the registry are unaffected. The four ways in (Explorer right-click, the picker above the Explorer tree, the toolbar button and the data grid right-click) are all labelled **View SQL Diagram**.
- The toolbar button (formerly Diagram, now View SQL Diagram) shows again from Tabularis 0.36.0 (TabularisDB/tabularis#1812, fixed on the Tabularis side). No plugin change.

## 1.2.5 (2026-12-10)

- Manifest `name` changed from `view-diagram` to `viewsqldiagram4tabularis`, the id the registry pinned at first submit. Installing from registry.tabularis.dev failed with "Plugin archive mismatch: registry expected id 'viewsqldiagram4tabularis' but the archive manifest reports 'view-diagram'". The plugin now installs into `plugins/drivers/viewsqldiagram4tabularis`; remove an old `plugins/drivers/view-diagram` folder by hand. No change in behaviour.

## 1.2.4 (2026-12-09)

- Manifest names `README.md` (`readme` field) so the plugin registry shows the README.
- Release workflow checks out by tag, because this repository uses SHA-256 commit IDs. No change in behaviour.

## 1.2.3 (2026-12-09)

- Manifest fixed for the Tabularium registry (registry.tabularis.dev): removed the fields its schema rejects (`$schema`, `author`, `default_port: null`); added `documentation_url`, `support`, `tags` and `min_runtime_version`; new one-line description. The author stays in `description`, `NOTICE` and `README.md`. No change in behaviour.

## 1.2.2 (2026-12-09)

- Author and licence: Carlos Lameiro, https://www.lameiro.net, Apache License 2.0. Named in `NOTICE`, `README.md`, the manifest, every source file and the top of `ui/dist/index.js`. No change in behaviour.

## 1.2.1 (2026-12-09)

- Join brackets: new rule, shared with PIVOT365 1.0.28. Only the brackets around the left-hand side of a join are dropped, and only when they hold a chain of joins. A bracketed join on the right (`t LEFT JOIN (u JOIN v ON …) ON …`) is kept and now reads; a bracketed UNION after FROM is never changed; `EXTRACT(YEAR FROM (x))` is left alone.
- Diagram: a bracketed join on the right is drawn table by table. The Edit tab says it cannot edit such views yet instead of showing an empty table.
- Edit: two copy buttons. **Copy Create New View SQL Statement** gives `CREATE VIEW` with a new name (default `<view>_new`, editable; `schema.name` allowed), leaving the original view alone. **Copy Edit View SQL Statement** gives the `CREATE OR REPLACE VIEW` that replaces this view, as before. A Showing switch picks which one is displayed and saved.
- 48 automated tests.

## 1.2.0 (2026-12-09)

- Diagram: an **all / used** switch on each table card shows every column of the table (read from the database on demand) instead of only the ones the view uses; used columns are marked with a dot.
- Edit: under each table, every column with a tick box. Ticking adds `alias.column` to the output (named `alias_column` when the name is taken); unticking removes it. A filter box appears for tables with many columns.
- Edit: column-name suggestions in the ON, expression, WHERE, GROUP BY, HAVING and ORDER BY fields, and when adding a table or column.
- Explorer: choosing a view in **View diagram** opens it at once (the Open button stays, to open it again).
- 37 automated tests.

## 1.1.1 (2026-12-09)

- SQL tab, Copy SQL and Save SQL… now give the SQL without the nested join parentheses MariaDB adds when it stores a view, so it can be pasted into tools that cannot read them (PIVOT365's visual editor, for one).

## 1.1.0 (2026-12-09)

Phase 4, editing (copy and run).

- New Edit tab for views built from one SELECT: change join types and ON conditions, add or remove tables, rename / edit / add / remove / reorder output columns, edit WHERE, GROUP BY, HAVING, ORDER BY, LIMIT and DISTINCT.
- Each field is parsed on its own; a typo is shown on the field and never reaches the statement.
- The generated CREATE OR REPLACE VIEW keeps the view's schema and, for MariaDB, its DEFINER, SQL SECURITY, ALGORITHM and CHECK OPTION. PostgreSQL: warning and DROP + CREATE option when columns are renamed, removed or reordered; materialized views are dropped and re-created.
- Problems check: outputs, joins or WHERE that still refer to a removed table are listed.
- The Diagram tab shows the edited version, with an Edited / Original switch.
- Copy statement (with confirmation) and Save SQL…; the plugin never writes to the database.
- 32 automated tests.

## 1.0.0 (2026-12-09)

First complete release of the plugin (phases 0 to 3).

- Diagram of a view: source tables, joins (INNER, LEFT, RIGHT, FULL, CROSS), filters, grouping and output columns, laid out left to right.
- Column lineage: hover or select an output column to highlight the source columns it comes from.
- Subqueries in FROM, WHERE and SELECT, LATERAL joins, CTEs (including recursive), UNION / INTERSECT / EXCEPT, window functions and named windows.
- Three ways in: Explorer view picker (no data needed), the data grid's right-click menu, and a toolbar button (hidden by a Tabularis 0.35.0 layering bug).
- Full-window panel with scrollbars, zoom from 5% to 600%, Fit, keyboard support (+, −, 0, 1, Tab, Enter).
- Formatted SQL tab; Copy SQL (with confirmation), Save SQL… (CREATE OR REPLACE VIEW), Export SVG… and Export PNG….
- MariaDB/MySQL and PostgreSQL; SQLite as a bonus. Handles MariaDB's stored-view quirks (nested join parentheses, charset introducers, COLLATE) and PostgreSQL casts.
- 24 automated tests on sample views.

## Development builds

- -07: Copy SQL confirmation.
- -06: Phase 2 syntax, Save SQL, Export SVG.
- -05: Explorer view picker.
- -04: full-window panel, scrollbars, wider zoom.
- -03: bundled English labels.
- -02: first diagram (Phase 1) and right-click menu entry.
- -01: Phase 0 scaffold.
