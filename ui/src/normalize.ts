// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// MariaDB stores a view's FROM clause with every join wrapped in its own
// pair of parentheses: from ((((t left join a on(...)) left join b on(...)) ...
// PostgreSQL's pg_get_viewdef does the same: FROM (a JOIN b ON ((...))).
// node-sql-parser rejects most of these, so unwrap parentheses that open
// right after FROM or JOIN (or right after another such parenthesis) and
// do not start a subquery. The join order and the ON conditions are kept,
// which is all the diagram needs.

type Paren = {open: number; close: number};

/** Positions of matching parentheses, skipping strings, identifiers and comments. */
function matchParens(sql: string): Paren[] {
    const pairs: Paren[] = [];
    const stack: number[] = [];
    let i = 0;
    while (i < sql.length) {
        const ch = sql[i];
        if (ch === "'" || ch === '"' || ch === '`') {
            i++;
            while (i < sql.length) {
                if (sql[i] === '\\' && ch !== '`') {
                    i += 2;
                    continue;
                }
                if (sql[i] === ch) {
                    if (sql[i + 1] === ch) {
                        i += 2;
                        continue;
                    }
                    break;
                }
                i++;
            }
            i++;
            continue;
        }
        if (ch === '-' && sql[i + 1] === '-') {
            const end = sql.indexOf('\n', i);
            i = end < 0 ? sql.length : end + 1;
            continue;
        }
        if (ch === '/' && sql[i + 1] === '*') {
            const end = sql.indexOf('*/', i + 2);
            i = end < 0 ? sql.length : end + 2;
            continue;
        }
        if (ch === '(') stack.push(i);
        else if (ch === ')') {
            const open = stack.pop();
            if (open !== undefined) pairs.push({open, close: i});
        }
        i++;
    }
    return pairs.sort((a, b) => a.open - b.open);
}

function previousWord(sql: string, pos: number): string {
    let i = pos - 1;
    while (i >= 0 && /\s/.test(sql[i])) i--;
    if (i >= 0 && sql[i] === '(') return '(';
    let end = i + 1;
    while (i >= 0 && /[A-Za-z_]/.test(sql[i])) i--;
    return sql.slice(i + 1, end).toLowerCase();
}

const SET_OR_QUERY = /^(select|with|values|union|except|intersect|minus)$/i;

/** Skips a string, quoted name or comment starting at i; returns the index after it, or i if none. */
function skipQuoted(sql: string, i: number): number {
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
        let j = i + 1;
        while (j < sql.length) {
            if (sql[j] === '\\' && ch !== '`') {
                j += 2;
                continue;
            }
            if (sql[j] === ch) {
                if (sql[j + 1] === ch) {
                    j += 2;
                    continue;
                }
                break;
            }
            j++;
        }
        return j + 1;
    }
    if (ch === '-' && sql[i + 1] === '-') {
        const end = sql.indexOf('\n', i);
        return end < 0 ? sql.length : end + 1;
    }
    if (ch === '/' && sql[i + 1] === '*') {
        const end = sql.indexOf('*/', i + 2);
        return end < 0 ? sql.length : end + 2;
    }
    return i;
}

/**
 * Whether the brackets at open..close hold a chain of joins: at their own level a
 * word ending in "join" and no SELECT / WITH / VALUES / UNION / EXCEPT / INTERSECT /
 * MINUS. A pair holding only another pair counts if that pair is a chain.
 */
function holdsJoinChain(sql: string, open: number, close: number, closeOf: Map<number, number>): boolean {
    let hasJoin = false;
    let words = 0;
    const inner: number[] = [];
    let other = false;
    let i = open + 1;
    while (i < close) {
        const skip = skipQuoted(sql, i);
        if (skip !== i) {
            if (sql[i] !== '-' && sql[i] !== '/') other = true;
            i = skip;
            continue;
        }
        const ch = sql[i];
        if (ch === '(') {
            inner.push(i);
            i = (closeOf.get(i) ?? close) + 1;
            continue;
        }
        if (/[A-Za-z_]/.test(ch)) {
            let j = i;
            while (j < close && /[\w$]/.test(sql[j])) j++;
            const word = sql.slice(i, j);
            if (SET_OR_QUERY.test(word)) return false;
            if (/join$/i.test(word)) hasJoin = true;
            words++;
            i = j;
            continue;
        }
        if (!/\s/.test(ch)) other = true;
        i++;
    }
    if (hasJoin) return true;
    if (!words && !other && inner.length === 1) return holdsJoinChain(sql, inner[0], closeOf.get(inner[0]) as number, closeOf);
    return false;
}

/**
 * Drops the brackets MariaDB and PostgreSQL put around the left-hand side of joins:
 * (A JOIN B) JOIN C is the same query as A JOIN B JOIN C. A pair goes only when it
 * opens right after FROM or right after the opening bracket of a join group, and
 * holds a chain of joins. A bracketed chain right after JOIN is the right-hand side
 * of a join: it is kept, but brackets just inside it can still go. Subqueries, set
 * queries (UNION…) and function brackets are never touched.
 */
export function unwrapJoinParens(sql: string): string {
    const pairs = matchParens(sql);
    const closeOf = new Map(pairs.map((p) => [p.open, p.close]));
    const groups = new Set<number>();
    const chars = sql.split('');
    for (const {open, close} of pairs) {
        const prev = previousWord(sql, open);
        if (prev === 'join') {
            if (holdsJoinChain(sql, open, close, closeOf)) groups.add(open);
            continue;
        }
        const inGroup = prev === '(' && groups.has(lastOpenBefore(sql, open));
        if (prev !== 'from' && !inGroup) continue;
        if (!holdsJoinChain(sql, open, close, closeOf)) continue;
        groups.add(open);
        chars[open] = ' ';
        chars[close] = ' ';
    }
    return chars.join('');
}

function lastOpenBefore(sql: string, pos: number): number {
    let i = pos - 1;
    while (i >= 0 && /\s/.test(sql[i])) i--;
    return i;
}

/** Applies fn to the parts of the SQL that are outside quotes and comments. */
function outsideQuotes(sql: string, fn: (code: string) => string): string {
    let out = '';
    let code = '';
    let i = 0;
    const flush = () => {
        out += fn(code);
        code = '';
    };
    while (i < sql.length) {
        const ch = sql[i];
        if (ch === "'" || ch === '"' || ch === '`') {
            flush();
            let j = i + 1;
            while (j < sql.length) {
                if (sql[j] === '\\' && ch !== '`') {
                    j += 2;
                    continue;
                }
                if (sql[j] === ch) {
                    if (sql[j + 1] === ch) {
                        j += 2;
                        continue;
                    }
                    break;
                }
                j++;
            }
            out += sql.slice(i, j + 1);
            i = j + 1;
            continue;
        }
        code += ch;
        i++;
    }
    flush();
    return out;
}

/** MariaDB: drop charset introducers (_utf8mb4'x') and COLLATE clauses. */
export function stripCharsets(sql: string): string {
    return outsideQuotes(sql, (code) =>
        code.replace(/(^|[^\w$])_[a-z0-9]+\s*$/i, '$1').replace(/(^|[^\w$])_[a-z0-9]+(?=\s*$)/i, '$1').replace(/\s+collate\s+[\w$]+/gi, ''),
    );
}

/** PostgreSQL: drop ::type casts, which the parser does not always accept. */
export function stripCasts(sql: string): string {
    return outsideQuotes(sql, (code) =>
        code.replace(/::\s*(?:"[^"]*"|[a-z_][\w]*)(?:\s+(?:varying|precision|without time zone|with time zone))?(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?(?:\[\])*/gi, ''),
    );
}

/** PostgreSQL: FILTER (WHERE …) right before OVER is not accepted; drop the FILTER. */
export function stripFilterBeforeOver(sql: string): string {
    return sql.replace(/\s+FILTER\s*\(\s*WHERE\s+(?:[^()]|\([^()]*\))*\)\s*(?=OVER\b)/gi, ' ');
}
