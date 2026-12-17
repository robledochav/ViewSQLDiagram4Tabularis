// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// Reads a view's SQL definition through the active connection with one
// read-only query, chosen by the connection's driver.

export type Dialect = 'mariadb' | 'postgresql' | 'sqlite';

export interface ViewSqlResult {
    dialect: Dialect;
    sql: string | null; // null: the object is not a view
}

type ExecuteQuery = (query: string) => Promise<{columns: string[]; rows: unknown[][]}>;

/** Pick the dialect from the driver id; null when the driver is not supported. */
export function dialectForDriver(driver: string | null | undefined): Dialect | null {
    const d = (driver ?? '').toLowerCase();
    if (d.includes('mysql') || d.includes('maria')) return 'mariadb';
    if (d.includes('postgres') || d === 'pg') return 'postgresql';
    if (d.includes('sqlite')) return 'sqlite';
    return null;
}

/** A SQL string literal, with quotes doubled; backslashes doubled for MariaDB. */
export function sqlString(value: string, dialect: Dialect): string {
    let v = value.replace(/'/g, "''");
    if (dialect === 'mariadb') v = v.replace(/\\/g, '\\\\');
    return `'${v}'`;
}

/** A double-quoted identifier for PostgreSQL. */
function pgIdent(value: string): string {
    return `"${value.replace(/"/g, '""')}"`;
}

export function viewDefinitionQuery(
    dialect: Dialect,
    name: string,
    schema: string | null | undefined,
): string {
    switch (dialect) {
        case 'mariadb':
            return (
                'SELECT VIEW_DEFINITION FROM information_schema.VIEWS' +
                ` WHERE TABLE_NAME = ${sqlString(name, dialect)}` +
                ` AND TABLE_SCHEMA = ${schema ? sqlString(schema, dialect) : 'DATABASE()'}`
            );
        case 'postgresql': {
            const qualified = schema ? `${pgIdent(schema)}.${pgIdent(name)}` : pgIdent(name);
            return (
                'SELECT pg_get_viewdef(c.oid, true) FROM pg_class c' +
                ` WHERE c.relkind IN ('v', 'm') AND c.oid = to_regclass(${sqlString(qualified, dialect)})`
            );
        }
        case 'sqlite':
            return `SELECT sql FROM sqlite_master WHERE type = 'view' AND name = ${sqlString(name, dialect)}`;
    }
}

export async function fetchViewSql(
    executeQuery: ExecuteQuery,
    dialect: Dialect,
    name: string,
    schema: string | null | undefined,
): Promise<ViewSqlResult> {
    const result = await executeQuery(viewDefinitionQuery(dialect, name, schema));
    const first = result.rows[0]?.[0];
    let sql = typeof first === 'string' && first.trim() ? first : null;
    // SQLite stores the whole CREATE VIEW statement; keep only the query.
    if (sql && dialect === 'sqlite') sql = sql.replace(/^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"[^"]*"|`[^`]*`|\[[^\]]*\]|[\w.$]+)(?:\s*\([^)]*\))?\s+AS\s+/i, '');
    return {dialect, sql};
}

/** Names of the views in a schema (the connection's current one when schema is empty). */
export function listViewsQuery(dialect: Dialect, schema: string | null | undefined): string {
    switch (dialect) {
        case 'mariadb':
            return `SELECT TABLE_NAME FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ${schema ? sqlString(schema, dialect) : 'DATABASE()'} ORDER BY TABLE_NAME`;
        case 'postgresql':
            return `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('v','m') AND n.nspname = ${schema ? sqlString(schema, dialect) : 'current_schema()'} ORDER BY c.relname`;
        case 'sqlite':
            return `SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name`;
    }
}

export async function listViews(executeQuery: ExecuteQuery, dialect: Dialect, schema: string | null | undefined): Promise<string[]> {
    const result = await executeQuery(listViewsQuery(dialect, schema));
    return result.rows.map((r) => String(r[0] ?? '')).filter(Boolean);
}

export interface ViewDetails {
    schema: string | null;
    definer: string | null;
    security: string | null;
    checkOption: string | null;
    algorithm: string | null;
    materialized: boolean;
}

/** What it takes to re-create the view as it is: its schema, and for MariaDB its definer and options. */
export async function fetchViewDetails(
    executeQuery: ExecuteQuery,
    dialect: Dialect,
    name: string,
    schema: string | null | undefined,
): Promise<ViewDetails> {
    const empty: ViewDetails = {schema: schema ?? null, definer: null, security: null, checkOption: null, algorithm: null, materialized: false};
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    try {
        if (dialect === 'mariadb') {
            const where = ` FROM information_schema.VIEWS WHERE TABLE_NAME = ${sqlString(name, dialect)} AND TABLE_SCHEMA = ${schema ? sqlString(schema, dialect) : 'DATABASE()'}`;
            let r;
            try {
                r = await executeQuery(`SELECT TABLE_SCHEMA, DEFINER, SECURITY_TYPE, CHECK_OPTION, ALGORITHM${where}`);
            } catch {
                r = await executeQuery(`SELECT TABLE_SCHEMA, DEFINER, SECURITY_TYPE, CHECK_OPTION, NULL${where}`);
            }
            const row = r.rows[0] ?? [];
            return {schema: str(row[0]) ?? empty.schema, definer: str(row[1]), security: str(row[2]), checkOption: str(row[3]), algorithm: str(row[4]), materialized: false};
        }
        if (dialect === 'postgresql') {
            const qualified = schema ? `${pgIdent(schema)}.${pgIdent(name)}` : pgIdent(name);
            const r = await executeQuery(
                `SELECT n.nspname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = to_regclass(${sqlString(qualified, dialect)})`,
            );
            const row = r.rows[0] ?? [];
            return {...empty, schema: str(row[0]) ?? empty.schema, materialized: row[1] === 'm'};
        }
    } catch {
        // fall through: the statement is still useful without these details
    }
    return dialect === 'sqlite' ? {...empty, schema: null} : empty;
}

export interface TableRef {
    schema: string | null;
    name: string;
}

export interface ColumnInfo {
    name: string;
    type: string;
}

/** Key used for a table in the column map: "schema.name" in lower case, or "name" without schema. */
export function tableKey(t: TableRef): string {
    return (t.schema ? `${t.schema}.${t.name}` : t.name).toLowerCase();
}

/**
 * Every column of the given tables, in table order, with one read-only query.
 * Tables without a schema are looked up in the connection's current schema.
 */
export async function fetchTableColumns(
    executeQuery: ExecuteQuery,
    dialect: Dialect,
    tables: TableRef[],
    defaultSchema: string | null | undefined,
): Promise<Map<string, ColumnInfo[]>> {
    const out = new Map<string, ColumnInfo[]>();
    const unique = tables.filter((t, i) => tables.findIndex((u) => tableKey(u) === tableKey(t)) === i);
    if (!unique.length) return out;
    const add = (key: string, col: ColumnInfo) => {
        const list = out.get(key) ?? [];
        list.push(col);
        out.set(key, list);
    };
    if (dialect === 'mariadb') {
        const schemaOf = (t: TableRef) => (t.schema ? sqlString(t.schema, dialect) : defaultSchema ? sqlString(defaultSchema, dialect) : 'DATABASE()');
        const pairs = unique.map((t) => `(TABLE_SCHEMA = ${schemaOf(t)} AND TABLE_NAME = ${sqlString(t.name, dialect)})`).join(' OR ');
        const r = await executeQuery(
            `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE ${pairs} ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
        );
        for (const row of r.rows) {
            const [schema, name, col, type] = row.map((v) => String(v ?? ''));
            for (const t of unique) {
                if (t.name.toLowerCase() !== name.toLowerCase()) continue;
                if (t.schema && t.schema.toLowerCase() !== schema.toLowerCase()) continue;
                add(tableKey(t), {name: col, type});
            }
        }
        return out;
    }
    if (dialect === 'postgresql') {
        const regs = unique.map((t) => `to_regclass(${sqlString(t.schema ? `${pgIdent(t.schema)}.${pgIdent(t.name)}` : pgIdent(t.name), dialect)})`);
        const r = await executeQuery(
            `SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attrelid IN (${regs.join(', ')}) ORDER BY n.nspname, c.relname, a.attnum`,
        );
        for (const row of r.rows) {
            const [schema, name, col, type] = row.map((v) => String(v ?? ''));
            for (const t of unique) {
                if (t.name !== name && t.name.toLowerCase() !== name) continue;
                if (t.schema && t.schema !== schema && t.schema.toLowerCase() !== schema) continue;
                add(tableKey(t), {name: col, type});
            }
        }
        return out;
    }
    for (const t of unique) {
        const r = await executeQuery(`SELECT name, type FROM pragma_table_info(${sqlString(t.name, dialect)})`);
        for (const row of r.rows) add(tableKey(t), {name: String(row[0] ?? ''), type: String(row[1] ?? '')});
    }
    return out;
}
