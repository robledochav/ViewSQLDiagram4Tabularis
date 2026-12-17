// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// Editing a view: the parsed statement is changed in place (on a copy),
// then turned back into SQL. Pieces typed by the user (an ON condition,
// a column expression, a WHERE) are parsed on their own first, so a typo
// is reported on that field and never reaches the statement.

import {Parser as MariaParser} from 'node-sql-parser/build/mariadb';
import {Parser as PgParser} from 'node-sql-parser/build/postgresql';
import type {Dialect} from './fetchViewSql';
import {parseView} from './model';
import type {QueryModel} from './model';
import {stripCasts, stripCharsets, stripFilterBeforeOver, unwrapJoinParens} from './normalize';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ast = any;

interface ParserLike {
    astify(sql: string, opt?: object): Ast;
    sqlify(ast: Ast, opt?: object): string;
    exprToSQL(expr: Ast, opt?: object): string;
}

export const JOIN_TYPES = ['INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN'] as const;

export interface EditSession {
    dialect: Dialect;
    parser: ParserLike;
    opt: object;
    /** The statement as first read; edits never change it. */
    original: Ast;
    /** True when the stored SQL could only be read after dropping details (casts, collations). */
    lossy: boolean;
}

export class FragmentError extends Error {}

export function startEdit(sql: string, dialect: Dialect): EditSession | {error: string} {
    const parser = (dialect === 'postgresql' ? new PgParser() : new MariaParser()) as unknown as ParserLike;
    const opt = {database: dialect === 'postgresql' ? 'PostgresQL' : 'MariaDB'};
    const base = unwrapJoinParens(sql.trim().replace(/;\s*$/, ''));
    const attempts =
        dialect === 'postgresql' ? [base, stripFilterBeforeOver(base), stripCasts(stripFilterBeforeOver(base))] : [base, stripCharsets(base)];
    for (let i = 0; i < attempts.length; i++) {
        try {
            let ast = parser.astify(attempts[i], opt);
            if (Array.isArray(ast)) ast = ast[0];
            if (ast?.type !== 'select') return {error: 'notSelect'};
            if (ast._next) return {error: 'setOperation'};
            if (Array.isArray(ast.from) && ast.from.some((f: Ast) => Array.isArray(f?.expr))) return {error: 'joinGroup'};
            return {dialect, parser, opt, original: ast, lossy: i > 0};
        } catch {
            // try the next form
        }
    }
    return {error: 'parse'};
}

export function clone<T>(ast: T): T {
    return JSON.parse(JSON.stringify(ast));
}

export function toSql(session: EditSession, ast: Ast): string {
    return session.parser.sqlify(ast, session.opt);
}

export function exprText(session: EditSession, expr: Ast): string {
    if (expr == null) return '';
    try {
        return unwrapOuter(session.parser.exprToSQL(expr, session.opt));
    } catch {
        return '';
    }
}

/** Parses "SELECT 1 FROM x <clause>" and returns one piece of it. */
function fragment(session: EditSession, sql: string, pick: (ast: Ast) => Ast): Ast {
    let ast: Ast;
    try {
        ast = session.parser.astify(sql, session.opt);
    } catch (error) {
        const e = error as {message?: string};
        const found = /but (.*) found/.exec(e.message ?? '')?.[1];
        throw new FragmentError(found ? `unexpected ${found}` : 'not valid SQL here');
    }
    if (Array.isArray(ast)) {
        if (ast.length !== 1) throw new FragmentError('only one expression is allowed');
        ast = ast[0];
    }
    return pick(ast);
}

const DUMMY = 'SELECT 1 FROM vd_dummy';

export const parseCondition = (s: EditSession, text: string) => fragment(s, `${DUMMY} WHERE ${text}`, (a) => a.where);
export const parseSelectItem = (s: EditSession, text: string) => fragment(s, `SELECT ${text} FROM vd_dummy`, (a) => {
    if (!Array.isArray(a.columns) || a.columns.length !== 1) throw new FragmentError('enter one expression');
    return a.columns[0].expr ?? a.columns[0];
});
export const parseGroupBy = (s: EditSession, text: string) => fragment(s, `${DUMMY} GROUP BY ${text}`, (a) => a.groupby);
export const parseOrderBy = (s: EditSession, text: string) => fragment(s, `${DUMMY} ORDER BY ${text}`, (a) => a.orderby);
export const parseLimit = (s: EditSession, text: string) => fragment(s, `${DUMMY} LIMIT ${text}`, (a) => a.limit);
export const parseTableRef = (s: EditSession, text: string) =>
    fragment(s, `SELECT 1 FROM ${text}`, (a) => {
        const f = Array.isArray(a.from) ? a.from : [];
        if (f.length !== 1 || !f[0].table) throw new FragmentError('enter one table or view name, like schema.table');
        return f[0];
    });

export function groupByText(s: EditSession, ast: Ast): string {
    const cols = Array.isArray(ast.groupby) ? ast.groupby : ast.groupby?.columns;
    return Array.isArray(cols) ? cols.map((c: Ast) => exprText(s, c)).join(', ') : '';
}

export function orderByText(s: EditSession, list: Ast): string {
    if (!Array.isArray(list)) return '';
    return list.map((o: Ast) => `${exprText(s, o.expr)}${o.type && o.type !== 'ASC' ? ` ${o.type}` : ''}`).join(', ');
}

export function limitTextOf(ast: Ast): string {
    const values = ast.limit?.value;
    if (!Array.isArray(values) || !values.length) return '';
    const nums = values.map((v: Ast) => String(v.value));
    if (nums.length === 1) return nums[0];
    return ast.limit.seperator === 'offset' ? `${nums[0]} OFFSET ${nums[1]}` : `${nums[0]}, ${nums[1]}`;
}

/** Names of the outputs, as the view exposes them (for the PostgreSQL column check). */
export function outputNames(s: EditSession, ast: Ast): string[] {
    const cols: Ast[] = Array.isArray(ast.columns) ? ast.columns : [];
    return cols.map((c) => {
        if (c.as) return typeof c.as === 'string' ? c.as : String(c.as.value ?? c.as);
        const e = c.expr ?? c;
        if (e.type === 'column_ref') return typeof e.column === 'string' ? e.column : String(e.column?.expr?.value ?? '');
        return exprText(s, e);
    });
}

export interface ViewInfo {
    schema: string | null;
    name: string;
    /** MariaDB only. */
    definer?: string | null;
    security?: string | null;
    checkOption?: string | null;
    algorithm?: string | null;
    /** PostgreSQL: a materialized view cannot be replaced in place. */
    materialized?: boolean;
}

export function quoteIdent(dialect: Dialect, name: string): string {
    return dialect === 'postgresql' ? `"${name.replace(/"/g, '""')}"` : `\`${name.replace(/`/g, '``')}\``;
}

function quoteDefiner(definer: string): string {
    const at = definer.lastIndexOf('@');
    if (at < 0) return definer;
    const user = definer.slice(0, at);
    const host = definer.slice(at + 1);
    return `\`${user.replace(/`/g, '``')}\`@\`${host.replace(/`/g, '``')}\``;
}

export interface Statement {
    sql: string;
    warnings: string[];
}

/** The statement that applies the edited view. Warnings are keys for the translator. */
export function buildStatement(s: EditSession, ast: Ast, body: string, info: ViewInfo, dropAndCreate: boolean): Statement {
    const warnings: string[] = [];
    const target = info.schema ? `${quoteIdent(s.dialect, info.schema)}.${quoteIdent(s.dialect, info.name)}` : quoteIdent(s.dialect, info.name);
    const text = body.trim().replace(/;\s*$/, '');
    if (s.dialect === 'postgresql') {
        const before = outputNames(s, s.original);
        const after = outputNames(s, ast);
        const keepsColumns = before.every((n, i) => after[i] === n);
        if (info.materialized) {
            warnings.push('stmt.materialized');
            return {sql: `DROP MATERIALIZED VIEW ${target};\nCREATE MATERIALIZED VIEW ${target} AS\n${text};\n`, warnings};
        }
        if (!keepsColumns && !dropAndCreate) warnings.push('stmt.pgColumns');
        if (dropAndCreate) {
            warnings.push('stmt.dropLoses');
            return {sql: `DROP VIEW ${target};\nCREATE VIEW ${target} AS\n${text};\n`, warnings};
        }
        return {sql: `CREATE OR REPLACE VIEW ${target} AS\n${text};\n`, warnings};
    }
    const parts = ['CREATE OR REPLACE'];
    if (info.algorithm && info.algorithm.toUpperCase() !== 'UNDEFINED') parts.push(`ALGORITHM = ${info.algorithm.toUpperCase()}`);
    if (info.definer) parts.push(`DEFINER = ${quoteDefiner(info.definer)}`);
    if (info.security) parts.push(`SQL SECURITY ${info.security.toUpperCase()}`);
    parts.push(`VIEW ${target} AS`);
    const check = info.checkOption && info.checkOption.toUpperCase() !== 'NONE' ? `\nWITH ${info.checkOption.toUpperCase()} CHECK OPTION` : '';
    if (!info.definer) warnings.push('stmt.noDefiner');
    return {sql: `${parts.join(' ')}\n${text}${check};\n`, warnings};
}

export interface Check {
    model: QueryModel | null;
    problems: string[];
}

/** Re-reads the edited SQL and lists references to aliases that no longer exist. */
export function checkEdited(sql: string, dialect: Dialect): Check {
    let model: QueryModel;
    try {
        const m = parseView(sql, dialect);
        if (m.kind !== 'select') return {model: null, problems: []};
        model = m;
    } catch (e) {
        return {model: null, problems: [e instanceof Error ? e.message : String(e)]};
    }
    const aliases = new Set(model.sources.map((x) => x.alias.toLowerCase()));
    const problems = new Set<string>();
    for (const o of model.outputs) {
        for (const r of o.sources) if (r.alias && !aliases.has(r.alias.toLowerCase())) problems.add(`${o.name} → ${r.alias}.${r.column}`);
    }
    const missing = (text: string) => prefixes(text).filter((p) => !aliases.has(p.toLowerCase()));
    for (const src of model.sources) {
        if (src.kind !== 'table' && src.joinType.endsWith(' subquery')) continue;
        for (const c of [...src.joinConditions, ...src.filters.filter((f) => f.origin === 'ON').map((f) => f.text)]) {
            for (const p of missing(c)) problems.add(`${src.alias} ON … ${p}.…`);
        }
    }
    for (const w of model.where) {
        if (/\bselect\b/i.test(w)) continue;
        for (const p of missing(w)) problems.add(`WHERE … ${p}.…`);
    }
    return {model, problems: [...problems]};
}

/** alias.column prefixes in an expression, ignoring quoted strings. */
function prefixes(text: string): string[] {
    const bare = text.replace(/'(?:[^']|'')*'/g, "''");
    const out: string[] = [];
    const re = /(?<![\w.$`"])([A-Za-z_][\w$]*)\.(?=[A-Za-z_`"])/g;
    let hit: RegExpExecArray | null;
    while ((hit = re.exec(bare))) if (!out.includes(hit[1])) out.push(hit[1]);
    return out;
}

/** Drops parentheses that wrap the whole text. */
function unwrapOuter(text: string): string {
    let t = text.trim();
    while (t.startsWith('(') && t.endsWith(')')) {
        let depth = 0;
        let wraps = true;
        let quote = '';
        for (let i = 0; i < t.length; i++) {
            const ch = t[i];
            if (quote) {
                if (ch === quote) quote = '';
                continue;
            }
            if (ch === "'" || ch === '"' || ch === '`') quote = ch;
            else if (ch === '(') depth++;
            else if (ch === ')') depth--;
            if (depth === 0 && i < t.length - 1) {
                wraps = false;
                break;
            }
        }
        if (!wraps) break;
        t = t.slice(1, -1).trim();
    }
    return t;
}

/* ---- Column tick boxes (Edit tab) ---- */

const plainName = (v: Ast): string => (v == null ? '' : typeof v === 'string' ? v : v.expr ? plainName(v.expr) : String(v.value ?? ''));

/** The table and column of an output that is just a column, like a.amount; null for anything else. */
export function directColumnOf(item: Ast): {table: string | null; column: string} | null {
    const e = item?.expr ?? item;
    if (e?.type !== 'column_ref') return null;
    const column = plainName(e.column);
    if (!column || column === '*') return null;
    return {table: e.table ? plainName(e.table) : null, column};
}

/** Index of the output that is exactly alias.column (or a bare column when the view reads one table), or -1. */
export function findPicked(ast: Ast, alias: string, column: string, onlyTable: boolean): number {
    const cols: Ast[] = Array.isArray(ast.columns) ? ast.columns : [];
    const a = alias.toLowerCase();
    const c = column.toLowerCase();
    return cols.findIndex((item) => {
        const d = directColumnOf(item);
        if (!d || d.column.toLowerCase() !== c) return false;
        return d.table ? d.table.toLowerCase() === a : onlyTable;
    });
}


/**
 * Ticks or unticks alias.column in the output (mutates ast). A new column goes at
 * the end; when its name is already taken it is named alias_column (then _2, _3…).
 */
export function toggleColumn(s: EditSession, ast: Ast, alias: string, column: string, onlyTable: boolean): void {
    if (!Array.isArray(ast.columns)) ast.columns = [];
    const at = findPicked(ast, alias, column, onlyTable);
    if (at >= 0) {
        if (ast.columns.length > 1) ast.columns.splice(at, 1);
        return;
    }
    const taken = new Set(outputNames(s, ast).map((n) => n.toLowerCase()));
    let as: string | null = null;
    if (taken.has(column.toLowerCase())) {
        const base = `${alias}_${column}`;
        as = base;
        for (let n = 2; taken.has(as.toLowerCase()); n++) as = `${base}_${n}`;
    }
    ast.columns.push({expr: parseSelectItem(s, `${quoteIdent(s.dialect, alias)}.${quoteIdent(s.dialect, column)}`), as});
}

/**
 * The statement that creates the edited query as a new view, leaving the original
 * alone. newName may be "name" (same schema as the original) or "schema.name".
 * MariaDB keeps ALGORITHM, SQL SECURITY and CHECK OPTION; the definer is whoever runs it.
 */
export function buildNewViewStatement(s: EditSession, body: string, info: ViewInfo, newName: string): Statement {
    const warnings: string[] = [];
    const raw = newName.trim().replace(/[`"]/g, '');
    const dot = raw.lastIndexOf('.');
    const schema = dot > 0 ? raw.slice(0, dot) : info.schema;
    const name = dot > 0 ? raw.slice(dot + 1) : raw;
    const target = schema ? `${quoteIdent(s.dialect, schema)}.${quoteIdent(s.dialect, name)}` : quoteIdent(s.dialect, name);
    const text = body.trim().replace(/;\s*$/, '');
    if (!name) warnings.push('stmt.newNameMissing');
    else if (name.toLowerCase() === info.name.toLowerCase() && (schema ?? '').toLowerCase() === (info.schema ?? '').toLowerCase()) warnings.push('stmt.newNameSame');
    if (s.dialect === 'postgresql') {
        const kind = info.materialized ? 'MATERIALIZED VIEW' : 'VIEW';
        return {sql: `CREATE ${kind} ${target} AS\n${text};\n`, warnings};
    }
    const parts = ['CREATE'];
    if (info.algorithm && info.algorithm.toUpperCase() !== 'UNDEFINED') parts.push(`ALGORITHM = ${info.algorithm.toUpperCase()}`);
    if (info.security) parts.push(`SQL SECURITY ${info.security.toUpperCase()}`);
    parts.push(`VIEW ${target} AS`);
    const check = info.checkOption && info.checkOption.toUpperCase() !== 'NONE' ? `\nWITH ${info.checkOption.toUpperCase()} CHECK OPTION` : '';
    return {sql: `${parts.join(' ')}\n${text}${check};\n`, warnings};
}
