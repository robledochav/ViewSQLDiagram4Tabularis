import {describe, expect, it} from 'vitest';
import {Parser} from 'node-sql-parser/build/mariadb';
import {unwrapJoinParens} from '../src/normalize';
import {parseView} from '../src/model';
import {startEdit} from '../src/edit';

const p = new Parser();
const reads = (sql: string) => p.astify(unwrapJoinParens(sql), {database: 'MariaDB'});
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

describe('join bracket rule (PIVOT365 1.0.28 cases)', () => {
    it('drops left-hand join brackets', () => {
        const sql = 'SELECT t.a FROM ((t LEFT JOIN a ON(a.id = t.a)) LEFT JOIN b ON(b.id = t.b))';
        expect(squash(unwrapJoinParens(sql))).toBe('SELECT t.a FROM t LEFT JOIN a ON(a.id = t.a) LEFT JOIN b ON(b.id = t.b)');
        reads(sql);
    });
    it('keeps a derived table inside a dropped group', () => {
        const sql = 'SELECT x.a FROM ((SELECT a FROM t) x JOIN u ON(u.a = x.a))';
        expect(unwrapJoinParens(sql)).toContain('(SELECT a FROM t) x');
        reads(sql);
    });
    it('leaves subqueries, IN lists and EXISTS alone', () => {
        for (const sql of [
            'SELECT x.a FROM (SELECT a FROM t WHERE a IN (SELECT b FROM u)) x',
            'SELECT t.a FROM t JOIN (SELECT a FROM u) z ON z.a = t.a',
            'SELECT a FROM t WHERE EXISTS (SELECT 1 FROM u) AND b IN (1,2)',
            "SELECT EXTRACT(YEAR FROM (t.d)) FROM t",
        ])
            expect(unwrapJoinParens(sql)).toBe(sql);
    });
    it('keeps a right-hand join group', () => {
        const sql = 'SELECT t.a FROM t LEFT JOIN (u JOIN v ON v.a = u.a) ON u.a = t.a';
        expect(unwrapJoinParens(sql)).toBe(sql);
        reads(sql);
    });
    it('keeps nested right-hand groups and drops brackets inside them', () => {
        const a = 'SELECT t.a FROM ((t LEFT JOIN (u JOIN v ON(v.a = u.a)) ON(u.a = t.a)) JOIN w ON(w.a = t.a))';
        expect(squash(unwrapJoinParens(a))).toBe('SELECT t.a FROM t LEFT JOIN (u JOIN v ON(v.a = u.a)) ON(u.a = t.a) JOIN w ON(w.a = t.a)');
        reads(a);
        const b = 'SELECT t.a FROM (t LEFT JOIN ((u JOIN v ON(v.a = u.a)) JOIN w ON(w.a = u.a)) ON(u.a = t.a))';
        expect(squash(unwrapJoinParens(b))).toBe('SELECT t.a FROM t LEFT JOIN ( u JOIN v ON(v.a = u.a) JOIN w ON(w.a = u.a)) ON(u.a = t.a)');
        reads(b);
    });
    it('never changes a bracketed UNION', () => {
        const sql = 'SELECT x.a FROM ((SELECT a FROM t) UNION (SELECT a FROM u)) x';
        expect(unwrapJoinParens(sql)).toBe(sql);
    });
    it('skips comments and strings', () => {
        const sql = "SELECT '(from (x))' AS s FROM ((t /* ( */ JOIN u ON(u.a = t.a)) -- (\nJOIN v ON(v.a = t.a))";
        const out = unwrapJoinParens(sql);
        expect(out).toContain("'(from (x))'");
        reads(sql);
        const dbl = 'SELECT t.a FROM ((t JOIN u ON (u.a = t.a)))';
        expect(squash(unwrapJoinParens(dbl))).toBe('SELECT t.a FROM t JOIN u ON (u.a = t.a)');
    });
});

describe('right-hand join group in the diagram', () => {
    it('draws every table of the group', () => {
        const m = parseView('SELECT t.a, v.b FROM t LEFT JOIN (u JOIN v ON v.a = u.a) ON u.a = t.a', 'mariadb');
        if (m.kind !== 'select') throw new Error('select expected');
        expect(m.sources.map((s) => `${s.joinType} ${s.alias}`)).toEqual(['FROM t', 'LEFT JOIN u', 'INNER JOIN v']);
        expect(m.outputs.map((o) => o.sources.map((r) => r.alias).join())).toEqual(['t', 'v']);
    });
    it('is not offered for editing', () => {
        expect(startEdit('SELECT t.a FROM t LEFT JOIN (u JOIN v ON v.a = u.a) ON u.a = t.a', 'mariadb')).toEqual({error: 'joinGroup'});
    });
});
