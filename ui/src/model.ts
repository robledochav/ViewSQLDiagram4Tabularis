// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// Turns a view's SQL into a model the diagram can draw: the sources
// (tables, subqueries, CTEs), how they are joined, the filters on each,
// the grouping, and which source columns feed each output column.

import {Parser as MariaParser} from 'node-sql-parser/build/mariadb';
import {Parser as PgParser} from 'node-sql-parser/build/postgresql';
import type {Dialect} from './fetchViewSql';
import {stripCasts, stripCharsets, stripFilterBeforeOver, unwrapJoinParens} from './normalize';

export type SourceKind = 'table' | 'subquery' | 'cte';

export interface ColumnRef {
    alias: string | null;
    column: string;
}

export interface Source {
    alias: string;
    kind: SourceKind;
    /** Table name, or the CTE's name; empty for a subquery. */
    name: string;
    schema: string | null;
    /** How this source joins in: 'FROM' for the first one. */
    joinType: string;
    /** ON conditions that link this source to others. */
    joinConditions: string[];
    /** Conditions that test only this source (from ON and WHERE). */
    filters: {text: string; origin: 'ON' | 'WHERE' | 'HAVING'}[];
    /** Columns of this source the view reads, in first-use order. */
    columns: string[];
    /** The inner query, for a subquery or CTE. */
    inner: QueryModel | null;
    /** A recursive CTE's reference to itself. */
    recursive?: boolean;
    /** For a subquery in WHERE / SELECT / HAVING: its SQL, shortened. */
    preview?: string;
}

export interface JoinEdge {
    from: string;
    to: string;
    joinType: string;
    conditions: string[];
    origin: 'ON' | 'WHERE' | 'SUBQUERY';
}

export interface OutputColumn {
    name: string;
    expression: string;
    /** True when the output is a bare column, not an expression. */
    direct: boolean;
    sources: ColumnRef[];
    /** The OVER (...) part, for a window function. */
    window: string | null;
}

export interface QueryModel {
    kind: 'select';
    sources: Source[];
    edges: JoinEdge[];
    outputs: OutputColumn[];
    distinct: boolean;
    /** Conditions that touch no source or several (other than joins). */
    where: string[];
    groupBy: string[];
    having: string[];
    orderBy: string[];
    limit: string | null;
    ctes: {name: string; model: QueryModel | SetModel}[];
    /** Named windows from the WINDOW clause: name -> definition. */
    windows: {name: string; definition: string}[];
}

export interface SetModel {
    kind: 'set';
    /** UNION / UNION ALL / INTERSECT / EXCEPT between parts[i] and parts[i+1]. */
    operators: string[];
    parts: QueryModel[];
    orderBy: string[];
    limit: string | null;
}

export type ViewModel = QueryModel | SetModel;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ast = any;

interface ParserLike {
    astify(sql: string, opt?: object): Ast;
    exprToSQL(expr: Ast, opt?: object): string;
}

const parsers: Record<Dialect, () => ParserLike> = {
    mariadb: () => new MariaParser() as unknown as ParserLike,
    sqlite: () => new MariaParser() as unknown as ParserLike,
    postgresql: () => new PgParser() as unknown as ParserLike,
};

const parserDatabase: Record<Dialect, string> = {
    mariadb: 'MariaDB',
    sqlite: 'MariaDB',
    postgresql: 'PostgresQL',
};

export class ParseError extends Error {}

export function parseView(sql: string, dialect: Dialect): ViewModel {
    const parser = parsers[dialect]();
    const opt = {database: parserDatabase[dialect]};
    const base = unwrapJoinParens(stripTrailing(sql));
    // Try the SQL as stored first, then with constructs the parser trips on removed.
    const attempts =
        dialect === 'postgresql'
            ? [base, stripFilterBeforeOver(base), stripCasts(stripFilterBeforeOver(base))]
            : [base, stripCharsets(base)];
    let ast: Ast;
    let firstError: unknown = null;
    for (const attempt of attempts) {
        try {
            ast = parser.astify(attempt, opt);
            firstError = null;
            break;
        } catch (error) {
            firstError ??= error;
        }
    }
    if (firstError) {
        const e = firstError as {message?: string; location?: {start?: {line?: number; column?: number}}};
        const at = e.location?.start ? `line ${e.location.start.line}, column ${e.location.start.column}` : '';
        const found = /but (.*) found/.exec(e.message ?? '')?.[1];
        throw new ParseError([at, found ? `unexpected ${found}` : (e.message ?? '').slice(0, 120)].filter(Boolean).join(': '));
    }
    if (Array.isArray(ast)) {
        if (ast.length !== 1) throw new ParseError('Expected one statement');
        ast = ast[0];
    }
    if (!ast || ast.type !== 'select') throw new ParseError('Not a SELECT statement');
    const toSql = (expr: Ast) => tidy(safeExprToSql(parser, expr, opt), dialect);
    return buildAny(ast, toSql, new Map());
}

function stripTrailing(sql: string): string {
    return sql.trim().replace(/;\s*$/, '');
}

function safeExprToSql(parser: ParserLike, expr: Ast, opt: object): string {
    try {
        return parser.exprToSQL(expr, opt);
    } catch {
        return '…';
    }
}

/** Drops identifier quotes that only add noise in a diagram. */
function tidy(text: string, dialect: Dialect): string {
    let out = text;
    if (dialect === 'mariadb' || dialect === 'sqlite') out = out.replace(/`([A-Za-z_][\w$]*)`/g, '$1');
    out = out.replace(/"([a-z_][a-z0-9_$]*)"/g, '$1');
    return out;
}

type ToSql = (expr: Ast) => string;
type CteScope = Map<string, ViewModel | 'recursive'>;

function buildAny(ast: Ast, toSql: ToSql, scope: CteScope): ViewModel {
    const parts: Ast[] = [];
    const operators: string[] = [];
    let node: Ast = ast;
    while (node) {
        parts.push(node);
        if (node._next) operators.push(String(node.set_op ?? 'union').toUpperCase());
        node = node._next;
    }
    // CTEs are declared on the first part and visible in all parts.
    const localScope = new Map(scope);
    const ctes = buildCtes(ast.with, toSql, localScope);
    if (parts.length === 1) {
        const model = buildSelect(ast, toSql, localScope);
        model.ctes = ctes;
        return model;
    }
    const models = parts.map((part) => buildSelect({...part, _next: null}, toSql, localScope));
    models[0].ctes = ctes;
    const last = parts[parts.length - 1];
    return {
        kind: 'set',
        operators,
        parts: models,
        orderBy: orderList(last._orderby ?? null, toSql),
        limit: limitText(last._limit ?? null),
    };
}

function buildCtes(withList: Ast, toSql: ToSql, scope: CteScope) {
    const out: {name: string; model: ViewModel}[] = [];
    if (!Array.isArray(withList)) return out;
    for (const cte of withList) {
        const name = identName(cte.name);
        const stmt = cte.stmt?.ast ?? cte.stmt;
        if (!name || !stmt) continue;
        // While its body is read, the CTE's own name means a recursive reference.
        scope.set(name.toLowerCase(), 'recursive');
        const model = buildAny(stmt, toSql, scope);
        scope.set(name.toLowerCase(), model);
        out.push({name, model});
    }
    return out;
}

function identName(value: Ast): string {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
        if (typeof value.value === 'string') return value.value;
        if (value.expr) return identName(value.expr);
    }
    return '';
}

function columnName(ref: Ast): string {
    const c = ref.column;
    if (typeof c === 'string') return c;
    if (c?.expr?.value !== undefined) return String(c.expr.value);
    return identName(c) || '?';
}

function buildSelect(ast: Ast, toSql: ToSql, scope: CteScope): QueryModel {
    const sources: Source[] = [];
    const byAlias = new Map<string, Source>();
    const edges: JoinEdge[] = [];
    const where: string[] = [];

    const fromList: Ast[] = flattenJoinGroups(Array.isArray(ast.from) ? ast.from : ast.from ? [ast.from] : []);
    for (const item of fromList) {
        const source = makeSource(item, toSql, scope, sources.length === 0);
        if (!source) continue;
        // Keep aliases unique, so a table joined twice stays two nodes.
        let alias = source.alias;
        for (let n = 2; byAlias.has(alias.toLowerCase()); n++) alias = `${source.alias}#${n}`;
        source.alias = alias;
        sources.push(source);
        byAlias.set(alias.toLowerCase(), source);
    }

    const resolve = (ref: Ast): Source | null => {
        const table = ref.table ? identName(ref.table) : '';
        if (table) {
            const hit = byAlias.get(table.toLowerCase());
            if (hit) return hit;
            return sources.find((s) => s.name.toLowerCase() === table.toLowerCase()) ?? null;
        }
        return sources.length === 1 ? sources[0] : null;
    };
    const use = (ref: Ast): ColumnRef => {
        const column = columnName(ref);
        const source = resolve(ref);
        if (source && column !== '*' && !source.columns.includes(column)) source.columns.push(column);
        return {alias: source?.alias ?? (ref.table ? identName(ref.table) : null), column};
    };

    // Joins: split each ON into its AND-ed parts; a part that touches one
    // source is a filter on it, a part that touches several is a link.
    for (let i = 0; i < fromList.length && i < sources.length; i++) {
        const item = fromList[i];
        const source = sources[i];
        if (!item.on) {
            if (Array.isArray(item.using) && i > 0) {
                const cols = item.using.map(identName);
                const prev = sources[i - 1];
                cols.forEach((col: string) => {
                    for (const s of [prev, source]) if (!s.columns.includes(col)) s.columns.push(col);
                });
                const text = `USING (${cols.join(', ')})`;
                source.joinConditions.push(text);
                edges.push({from: prev.alias, to: source.alias, joinType: source.joinType, conditions: [text], origin: 'ON'});
            }
            continue;
        }
        for (const part of splitAnd(item.on)) {
            const text = unwrap(toSql(part));
            const touched = uniqueSources(collectRefs(part).map((r) => {
                use(r);
                return resolve(r);
            }));
            const others = touched.filter((s) => s !== source);
            if (touched.length <= 1) {
                if (/^true$/i.test(text)) continue;
                (touched[0] ?? source).filters.push({text, origin: 'ON'});
                continue;
            }
            source.joinConditions.push(text);
            const targets = others.length ? others : touched.slice(1);
            for (const other of targets) addEdge(edges, other.alias, source.alias, source.joinType, text, 'ON');
        }
    }

    // A LATERAL subquery reads columns of the sources before it.
    for (let i = 1; i < fromList.length && i < sources.length; i++) {
        const sub = fromList[i].expr?.ast ?? (fromList[i].expr?.type === 'select' ? fromList[i].expr : null);
        if (!sub) continue;
        const own = new Set(innerSourceNames(sub));
        for (const ref of collectDeepRefs(sub)) {
            const table = ref.table ? identName(ref.table).toLowerCase() : '';
            const outer = table && !own.has(table) ? byAlias.get(table) : undefined;
            if (!outer || outer === sources[i] || sources.indexOf(outer) > i) continue;
            const text = `uses ${outer.alias}.${columnName(ref)}`;
            if (!outer.columns.includes(columnName(ref))) outer.columns.push(columnName(ref));
            addEdge(edges, outer.alias, sources[i].alias, sources[i].joinType, text, 'ON');
        }
    }
    if (ast.where) {
        for (const part of splitAnd(ast.where)) {
            const text = unwrap(toSql(part));
            const touched = uniqueSources(collectRefs(part).map((r) => {
                use(r);
                return resolve(r);
            }));
            if (touched.length === 1 && !hasSubquery(part)) touched[0].filters.push({text, origin: 'WHERE'});
            else if (touched.length === 2 && isEquality(part)) {
                addEdge(edges, touched[0].alias, touched[1].alias, 'WHERE', text, 'WHERE');
                touched[1].joinConditions.push(text);
            } else where.push(text);
        }
    }

    // Every joined source gets a line, even with no usable condition (CROSS JOIN, ON TRUE).
    for (let i = 1; i < sources.length; i++) {
        const s = sources[i];
        if (edges.some((e) => e.to === s.alias || e.from === s.alias)) continue;
        const text = s.filters.find((f) => f.origin === 'ON')?.text ?? (s.joinType.includes('CROSS') ? 'no condition' : 'no join condition');
        edges.push({from: sources[0].alias, to: s.alias, joinType: s.joinType, conditions: [text], origin: 'ON'});
    }

    const outputs: OutputColumn[] = [];
    const columns: Ast[] = Array.isArray(ast.columns) ? ast.columns : [];
    for (const col of columns) {
        const expr = col.expr ?? col;
        if (expr?.type === 'column_ref' && columnName(expr) === '*') {
            const table = expr.table ? identName(expr.table) : '';
            const name = table ? `${table}.*` : '*';
            const targets = table ? [resolve(expr)].filter(Boolean) as Source[] : sources;
            outputs.push({name, expression: name, direct: true, sources: targets.map((s) => ({alias: s.alias, column: '*'})), window: null});
            continue;
        }
        const refs = dedupeRefs(collectRefs(expr).map(use));
        const direct = expr?.type === 'column_ref';
        const alias = col.as ? identName(col.as) : '';
        const name = alias || (direct ? columnName(expr) : toSql(expr));
        const expression = toSql(expr);
        const over = /\bOVER\s*(\(.*\)|[\w$]+)\s*$/is.exec(expression);
        outputs.push({name, expression, direct, sources: refs, window: over ? over[1] : null});
    }

    // Named windows (WINDOW w AS (...)): their columns feed the outputs using them.
    const windows: {name: string; definition: string}[] = [];
    for (const w of Array.isArray(ast.window?.expr) ? ast.window.expr : []) {
        const spec = w.as_window_specification?.window_specification ?? w.as_window_specification ?? {};
        const refs = collectRefs([spec.partitionby, spec.orderby]).map(use);
        const parts: string[] = [];
        if (Array.isArray(spec.partitionby) && spec.partitionby.length) parts.push(`PARTITION BY ${spec.partitionby.map((p: Ast) => toSql(p.expr ?? p)).join(', ')}`);
        if (Array.isArray(spec.orderby) && spec.orderby.length) parts.push(`ORDER BY ${orderList(spec.orderby, toSql).join(', ')}`);
        const name = identName(w.name);
        windows.push({name, definition: `(${parts.join(' ')})`});
        for (const o of outputs) {
            if (o.window !== name) continue;
            o.window = `${name} ${`(${parts.join(' ')})`}`;
            o.sources = dedupeRefs([...o.sources, ...refs]);
        }
    }

    const groupCols: Ast[] = Array.isArray(ast.groupby)
        ? ast.groupby
        : Array.isArray(ast.groupby?.columns)
          ? ast.groupby.columns
          : [];
    const groupBy = groupCols.map((g) => {
        collectRefs(g).forEach(use);
        return toSql(g);
    });
    const having: string[] = [];
    if (ast.having) {
        for (const part of splitAnd(ast.having)) {
            collectRefs(part).forEach(use);
            having.push(unwrap(toSql(part)));
        }
    }

    // Subqueries inside WHERE, the select list and HAVING become their own nodes,
    // linked (dashed) to the outer sources they refer to.
    const places: [string, Ast, number | null][] = [
        ['WHERE', ast.where, null],
        ...columns.map((c, i): [string, Ast, number | null] => ['SELECT', c.expr ?? c, i]),
        ['HAVING', ast.having, null],
    ];
    let n = 0;
    for (const [place, expr, outIndex] of places) {
        for (const sub of findSubqueries(expr)) {
            n++;
            const alias = `${place.toLowerCase()} subquery ${n}`;
            let inner: QueryModel;
            try {
                inner = buildAny(sub, toSql, scope) as QueryModel;
            } catch {
                continue;
            }
            const node: Source = {alias, kind: 'subquery', name: '', schema: null, joinType: `${place} subquery`, joinConditions: [], filters: [], columns: [], inner};
            sources.push(node);
            byAlias.set(alias.toLowerCase(), node);
            if (outIndex !== null && outputs[outIndex]) {
                node.columns.push('(result)');
                outputs[outIndex].sources.push({alias, column: '(result)'});
            } else node.columns.push('(condition)');
            const innerAliases = new Set(innerSourceNames(sub));
            const correlated = new Map<string, string[]>();
            for (const ref of collectDeepRefs(sub)) {
                const table = ref.table ? identName(ref.table) : '';
                if (!table || innerAliases.has(table.toLowerCase())) continue;
                const outer = byAlias.get(table.toLowerCase());
                if (!outer || outer === node) continue;
                const col = columnName(ref);
                if (!outer.columns.includes(col)) outer.columns.push(col);
                const list = correlated.get(outer.alias) ?? [];
                if (!list.includes(`${outer.alias}.${col}`)) list.push(`${outer.alias}.${col}`);
                correlated.set(outer.alias, list);
            }
            for (const [outerAlias, cols] of correlated) {
                edges.push({from: outerAlias, to: alias, joinType: place, conditions: cols.map((c) => `uses ${c}`), origin: 'SUBQUERY'});
                node.joinConditions.push(...cols.map((c) => `uses ${c}`));
            }
        }
    }

    return {
        kind: 'select',
        sources,
        edges,
        outputs,
        distinct: !!ast.distinct && String(ast.distinct.type ?? ast.distinct).toUpperCase().includes('DISTINCT'),
        where,
        groupBy,
        having,
        orderBy: orderList(ast.orderby, toSql),
        limit: limitText(ast.limit),
        ctes: [],
        windows,
    };
}

function makeSource(item: Ast, toSql: ToSql, scope: CteScope, first: boolean): Source | null {
    const joinType = first ? 'FROM' : String(item.join ?? 'CROSS JOIN').toUpperCase().replace(/\s+/g, ' ');
    const base = {joinType, joinConditions: [], filters: [], columns: []};
    const sub = item.expr?.ast ?? (item.expr?.type === 'select' ? item.expr : null);
    if (sub) {
        const alias = item.as ? identName(item.as) : 'subquery';
        return {...base, alias, kind: 'subquery', name: '', schema: null, inner: buildAny(sub, toSql, scope) as QueryModel};
    }
    if (item.table) {
        const name = identName(item.table);
        const alias = item.as ? identName(item.as) : name;
        const cte = !item.db ? scope.get(name.toLowerCase()) : undefined;
        if (cte === 'recursive') return {...base, alias, kind: 'cte', name, schema: null, inner: null, recursive: true};
        if (cte) return {...base, alias, kind: 'cte', name, schema: null, inner: cte as QueryModel};
        return {...base, alias, kind: 'table', name, schema: item.db ? identName(item.db) : (item.schema ? identName(item.schema) : null), inner: null};
    }
    if (item.expr) {
        // Table functions, VALUES lists and the like: show the expression.
        const alias = item.as ? identName(item.as) : 'expr';
        return {...base, alias, kind: 'table', name: toSql(item.expr), schema: null, inner: null};
    }
    return null;
}

function addEdge(edges: JoinEdge[], from: string, to: string, joinType: string, text: string, origin: 'ON' | 'WHERE') {
    const hit = edges.find((e) => e.from === from && e.to === to && e.origin === origin);
    if (hit) hit.conditions.push(text);
    else edges.push({from, to, joinType, conditions: [text], origin});
}

function splitAnd(expr: Ast): Ast[] {
    if (expr?.type === 'binary_expr' && String(expr.operator).toUpperCase() === 'AND') {
        return [...splitAnd(expr.left), ...splitAnd(expr.right)];
    }
    if (expr?.parentheses && expr.type === 'binary_expr' && String(expr.operator).toUpperCase() === 'AND') {
        return splitAnd({...expr, parentheses: false});
    }
    return [expr];
}

/** Subqueries directly inside an expression (not nested deeper in them). */
function findSubqueries(expr: Ast): Ast[] {
    const found: Ast[] = [];
    walk(expr, (node) => {
        if (node.ast && node.ast.type === 'select') found.push(node.ast);
        else if (node.type === 'select') found.push(node);
    });
    return found;
}

/** Aliases and table names a query (and its nested queries) defines. */
function innerSourceNames(ast: Ast): string[] {
    const names: string[] = [];
    const visit = (node: Ast, depth: number) => {
        if (!node || typeof node !== 'object' || depth > 200) return;
        if (Array.isArray(node)) return node.forEach((c) => visit(c, depth + 1));
        if (node.type === 'select' && Array.isArray(node.from)) {
            for (const f of node.from) {
                if (f.as) names.push(identName(f.as).toLowerCase());
                if (f.table) names.push(identName(f.table).toLowerCase());
            }
        }
        for (const key of Object.keys(node)) if (key !== 'loc') visit(node[key], depth + 1);
    };
    visit(ast, 0);
    return names;
}

/** All column references, including inside nested queries. */
function collectDeepRefs(ast: Ast): Ast[] {
    const refs: Ast[] = [];
    const visit = (node: Ast, depth: number) => {
        if (!node || typeof node !== 'object' || depth > 200) return;
        if (Array.isArray(node)) return node.forEach((c) => visit(c, depth + 1));
        if (node.type === 'column_ref') {
            refs.push(node);
            return;
        }
        for (const key of Object.keys(node)) if (key !== 'loc') visit(node[key], depth + 1);
    };
    visit(ast, 0);
    return refs;
}

function isEquality(expr: Ast): boolean {
    return expr?.type === 'binary_expr' && expr.operator === '=';
}

function hasSubquery(expr: Ast): boolean {
    let found = false;
    walk(expr, (node) => {
        if (node.ast || node.type === 'select') found = true;
    });
    return found;
}

/** Column references in an expression, not descending into subqueries. */
function collectRefs(expr: Ast): Ast[] {
    const refs: Ast[] = [];
    walk(expr, (node) => {
        if (node.type === 'column_ref') refs.push(node);
    });
    return refs;
}

function walk(node: Ast, visit: (node: Ast) => void, depth = 0): void {
    if (!node || typeof node !== 'object' || depth > 200) return;
    if (Array.isArray(node)) {
        for (const child of node) walk(child, visit, depth + 1);
        return;
    }
    visit(node);
    if (node.type === 'column_ref') return;
    if (node.ast || node.type === 'select') return;
    for (const key of Object.keys(node)) {
        if (key === 'loc') continue;
        walk(node[key], visit, depth + 1);
    }
}

function uniqueSources(list: (Source | null)[]): Source[] {
    const out: Source[] = [];
    for (const s of list) if (s && !out.includes(s)) out.push(s);
    return out;
}

function dedupeRefs(refs: ColumnRef[]): ColumnRef[] {
    const seen = new Set<string>();
    return refs.filter((r) => {
        const key = `${r.alias}\u0000${r.column}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function orderList(list: Ast, toSql: ToSql): string[] {
    if (!Array.isArray(list)) return [];
    return list.map((o) => `${toSql(o.expr)}${o.type && o.type !== 'ASC' ? ` ${o.type}` : ''}`);
}

function limitText(limit: Ast): string | null {
    const values = limit?.value;
    if (!Array.isArray(values) || values.length === 0) return null;
    const nums = values.map((v: Ast) => String(v.value));
    if (nums.length === 1) return nums[0];
    return limit.seperator === 'offset' ? `${nums[0]} OFFSET ${nums[1]}` : `${nums[0]}, ${nums[1]}`;
}

/** Every table the view reads, including inside subqueries and CTEs. */
export function countTables(model: ViewModel): number {
    const parts = model.kind === 'set' ? model.parts : [model];
    let n = 0;
    for (const p of parts) {
        for (const s of p.sources) n += s.kind === 'table' ? 1 : s.inner ? countTables(s.inner) : 0;
    }
    return n;
}

/** Removes one pair of parentheses that wraps the whole text. */
function unwrap(text: string): string {
    let t = text.trim();
    while (t.startsWith('(') && t.endsWith(')')) {
        let depth = 0;
        let wraps = true;
        for (let i = 0; i < t.length; i++) {
            if (t[i] === '(') depth++;
            else if (t[i] === ')') depth--;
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

/**
 * A bracketed join on the right of a join, as in t LEFT JOIN (u JOIN v ON …) ON …,
 * comes from the parser as one entry holding the inner joins. For the diagram its
 * tables are drawn one by one: the first takes the group's join type and ON (so the
 * group's link to the rest shows), the others keep their own joins.
 */
function flattenJoinGroups(list: Ast[]): Ast[] {
    const out: Ast[] = [];
    for (const item of list) {
        if (!Array.isArray(item?.expr)) {
            out.push(item);
            continue;
        }
        const inner = flattenJoinGroups(item.expr);
        inner.forEach((member, i) => {
            if (i === 0) out.push({...member, join: item.join, on: item.on, using: item.using});
            else out.push(member);
        });
    }
    return out;
}
