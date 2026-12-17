# ViewSQLDiagram4Tabularis

A [Tabularis](https://github.com/TabularisDB/tabularis) plugin that shows how a SQL view is built: the tables it reads, how they are joined, how rows are filtered and grouped, and which source columns feed each output column.

Works with MariaDB/MySQL and PostgreSQL connections (SQLite too), over any Tabularis connection including SSH tunnels. It only reads view definitions; it never changes your database.

## Install from the Tabularis registry (recommended)

ViewSQLDiagram4Tabularis is published on the Tabularis plugin registry:
**[registry.tabularis.dev/plugins/viewsqldiagram4tabularis](https://registry.tabularis.dev/plugins/viewsqldiagram4tabularis)**

1. Start Tabularis (0.35.0 or later).
2. Open the registry page above and click **Open in Tabularis Desktop**.
3. In Tabularis, check the **Install plugin from registry** dialog (name `viewsqldiagram4tabularis`, signature verified) and click **Install**.
4. Open **Settings › Plugins › Installed**: **viewsqldiagram4tabularis** is switched on and shows **Up to date**.

You can also search for `viewsqldiagram4tabularis` in **Settings › Plugins** inside Tabularis. Updates appear under **Settings › Plugins › Updates**. Packages are available for Windows, Linux and macOS (x64 and arm64).

If an older copy named **view-diagram** (1.2.4 or earlier) is installed, it shows as a separate card: keep it switched off and switch **viewsqldiagram4tabularis** on.

## Manual

The full manual, with screenshots: **[View Diagram 1.2.5 plugin for Tabularis manual -07.pdf](View%20Diagram%201.2.5%20plugin%20for%20Tabularis%20manual%20-07.pdf)**

## Install by hand (Windows, without the registry)

1. Close Tabularis.
2. Unzip `view-diagram-plugin-win-x64-<version>.zip` into
   `%APPDATA%\tabularis\plugins\drivers\viewsqldiagram4tabularis\`
   so that the folder holds `.tabularium`, `view-diagram-plugin.exe`, `locales\` and `ui\`.
3. Start Tabularis, open **Settings › Plugins**, and make sure **viewsqldiagram4tabularis** (ViewSQLDiagram4Tabularis) is switched on.

To update, replace the files and switch the plugin off and on (or restart Tabularis).

The plugin is listed as a driver only because Tabularis requires every plugin to carry one. Do not create connections with it.

## Use

- **Explorer, right-click (Tabularis 0.37.0 or later):** right-click a view in the Explorer and choose **View SQL Diagram**. It opens at once, and no data is loaded.
- **Explorer:** under the connection header, pick a view in **View SQL Diagram** and it opens at once (**Open** opens the chosen view again). No data is loaded.
- **Data grid:** with a view's data open, right-click a row and choose **View SQL Diagram**.
- **Toolbar (Tabularis 0.36.0 or later):** a **View SQL Diagram** button in the data grid toolbar. Tabularis 0.35.0 drew plugin toolbar buttons underneath the toolbar, so it is hidden there.

In the panel:

| Action | How |
| --- | --- |
| Move around | Scrollbars, drag the background, or mouse wheel (Shift+wheel for left/right) |
| Zoom | Ctrl+wheel, the + and − buttons, or the + / − keys; 0 fits, 1 is 100% |
| Details | Click a table, a join line or an output column |
| Lineage | Hover an output column |
| All columns of a table | The **all** switch on a table's card (click again for **used**); columns the view uses are marked with a dot |
| Inner queries | "Open ›" on a subquery or CTE; the breadcrumb goes back |
| SQL | SQL tab, Copy SQL, Save SQL… |
| Images | Export SVG…, Export PNG… |

Legend: line colour is the join type, dashed lines are joins in WHERE or links to subqueries, ⏷ marks a filter, ƒ an expression, w a window function.

## Editing a view

The **Edit** tab changes a view built from a single SELECT (joins, columns, filters, grouping, order). The statement on the right updates as you go. Then use one of the two buttons: **Copy Create New View SQL Statement** (`CREATE VIEW` under a new name you type; the original view is untouched) or **Copy Edit View SQL Statement** (`CREATE OR REPLACE VIEW`, which replaces this view). Open a console on the same connection in Tabularis, paste and run. The plugin itself never writes to the database (Tabularis only allows plugins read-only SQL).

Under each table, **Columns** lists every column of that table with a tick box: tick one to add it to the output (as `alias.column`, renamed `alias_column` if the name is taken), untick it to remove it. In the ON, expression and filter fields, typing `alias.` lists that table's columns, and typing a word lists matching tables and columns; arrow keys move, Enter or Tab accepts, Escape closes.

For MariaDB the statement keeps the view's DEFINER and SQL SECURITY. For PostgreSQL, renaming, removing or reordering columns needs DROP VIEW + CREATE VIEW (a tick box), which drops the view's grants.

## Limits

- Views made of UNION / INTERSECT / EXCEPT can be viewed but not edited yet.
- Comments and hand formatting are not kept in an edited statement (the database does not store them either).
- If a view's SQL cannot be read, the panel says where and shows the SQL as stored.

## Build from source

Requirements: Node 20+, and Rust with the `x86_64-pc-windows-gnu` target and MinGW for the Windows stub driver (or build natively on Windows).

```bash
cd ui && npm install && npm test && npm run build      # ui/dist/index.js
cargo build --release --target x86_64-pc-windows-gnu    # stub driver .exe
```

Package `.tabularium`, the `.exe`, `locales/` and `ui/dist/index.js` into the zip.

## Author and licence

Written by Carlos Lameiro, https://www.lameiro.net. Copyright 2026 Carlos Lameiro.

Licensed under the Apache License, Version 2.0, the same licence as Tabularis (see `LICENSE` and `NOTICE`, or https://www.apache.org/licenses/LICENSE-2.0). Bundled third-party code: see `THIRD-PARTY-LICENSES.txt`.
