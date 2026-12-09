import {readFileSync, readdirSync} from 'fs';
import {join} from 'path';
import {describe, expect, it} from 'vitest';
import {parseView} from '../src/model';
import type {QueryModel, SetModel} from '../src/model';
import {unwrapJoinParens} from '../src/normalize';

const dir = join(__dirname, '..', 'samples');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const q = (f: string, d: 'mariadb' | 'postgresql') => parseView(read(f), d) as QueryModel;

describe('every sample view parses', () => {
    for (const f of readdirSync(join(dir, 'corpus'))) {
        it(f, () => {
            const dialect = f.split('.')[1] as 'mariadb' | 'postgresql';
            expect(() => parseView(read(`corpus/${f}`), dialect)).not.toThrow();
        });
    }
});

describe('MariaDB stored view (v_bi365_fee2 shape)', () => {
    const m = q('v_bi365_fee2.sql', 'mariadb');
    it('finds 20 sources, 1 FROM and 19 LEFT JOINs', () => {
        expect(m.sources).toHaveLength(20);
        expect(m.sources[0]).toMatchObject({alias: 't', joinType: 'FROM', name: 'llx_bi365_m_fee2_current'});
        expect(m.sources.slice(1).every((s) => s.joinType === 'LEFT JOIN')).toBe(true);
    });
    it('turns single-table ON parts into filters', () => {
        expect(m.sources.find((s) => s.alias === 'ksc')?.filters.map((f) => f.text)).toEqual(["ksc.code = 'SCENARIO'"]);
    });
    it('links joins between the right aliases', () => {
        expect(m.edges.find((e) => e.to === 'yp')).toMatchObject({from: 'cpe', conditions: ['yp.rowid = cpe.fk_parent']});
    });
    it('traces output lineage', () => {
        const rg = m.outputs.find((o) => o.name === 'Region_group');
        expect(rg?.sources.map((r) => `${r.alias}.${r.column}`)).toEqual(['prg.label', 'crg.label', 't.c_region']);
    });
});

describe('PostgreSQL', () => {
    it('CTE, derived table, grouping and limit', () => {
        const m = q('pg_orders.sql', 'postgresql');
        expect(m.sources.map((s) => `${s.alias}:${s.kind}`)).toEqual(['c:table', 'r:cte', 'x:subquery']);
        expect(m.groupBy).toEqual(['c.name', 'x.region_name']);
        expect(m.limit).toBe('100');
        expect(m.ctes.map((c) => c.name)).toEqual(['recent']);
    });
    it('LATERAL and correlated subqueries are linked to the outer table', () => {
        const m = q('corpus/p03_exists_lateral.postgresql.sql', 'postgresql');
        expect(m.edges.map((e) => `${e.from}>${e.to}:${e.origin}`)).toEqual([
            'c>l:ON',
            'c>where subquery 1:SUBQUERY',
            'c>select subquery 2:SUBQUERY',
        ]);
    });
    it('named windows feed lineage', () => {
        const m = q('corpus/p01_window.postgresql.sql', 'postgresql');
        const running = m.outputs.find((o) => o.name === 'running');
        expect(running?.window).toContain('PARTITION BY o.customer_id');
        expect(running?.sources.map((r) => r.column)).toContain('created_at');
    });
    it('INTERSECT / EXCEPT become a set of parts', () => {
        const m = parseView(read('corpus/p05_intersect.postgresql.sql'), 'postgresql') as SetModel;
        expect(m.kind).toBe('set');
        expect(m.operators).toEqual(['INTERSECT', 'EXCEPT']);
    });
});

describe('recursive CTE', () => {
    it('marks the self reference instead of recursing', () => {
        const m = q('corpus/m04_recursive.mariadb.sql', 'mariadb');
        const tree = m.ctes[0].model as SetModel;
        expect(tree.kind).toBe('set');
        expect(tree.parts[1].sources.find((s) => s.alias === 't')).toMatchObject({kind: 'cte', recursive: true, inner: null});
    });
});

describe('normalisation', () => {
    it('unwraps MariaDB join parentheses but keeps subqueries', () => {
        expect(unwrapJoinParens('select 1 from ((a join b on(a.x = b.x)) join (select 1) c on(1))').replace(/\s+/g, ' ')).toBe(
            'select 1 from a join b on(a.x = b.x) join (select 1) c on(1) ',
        );
    });
});
