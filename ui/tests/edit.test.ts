import {readFileSync} from 'fs';
import {join} from 'path';
import {describe, expect, it} from 'vitest';
import {buildNewViewStatement, buildStatement, checkEdited, clone, parseCondition, parseSelectItem, startEdit, toSql} from '../src/edit';
import type {EditSession} from '../src/edit';

const read = (f: string) => readFileSync(join(__dirname, '..', 'samples', f), 'utf8');
const session = (f: string, d: 'mariadb' | 'postgresql') => {
    const s = startEdit(read(f), d);
    if ('error' in s) throw new Error(s.error);
    return s as EditSession;
};

describe('editing the MariaDB view', () => {
    const s = session('v_bi365_fee2.sql', 'mariadb');
    it('unchanged statement keeps definer, security and schema', () => {
        const st = buildStatement(s, s.original, toSql(s, s.original), {schema: 'dolibarr', name: 'v_bi365_fee2', definer: 'admin@%', security: 'DEFINER', checkOption: 'NONE', algorithm: 'UNDEFINED'}, false);
        expect(st.sql.startsWith('CREATE OR REPLACE DEFINER = `admin`@`%` SQL SECURITY DEFINER VIEW `dolibarr`.`v_bi365_fee2` AS\n')).toBe(true);
        expect(st.warnings).toEqual([]);
    });
    it('changes a join type and an ON condition', () => {
        const a = clone(s.original);
        a.from[1].join = 'INNER JOIN';
        a.from[1].on = parseCondition(s, '`tp`.`rowid` = `t`.`fk_template` AND `tp`.`active` = 1');
        const sql = toSql(s, a);
        expect(sql).toContain('INNER JOIN `dolibarr`.`llx_bi365_template` AS `tp` ON `tp`.`rowid` = `t`.`fk_template` AND `tp`.`active` = 1');
        const c = checkEdited(sql, 'mariadb');
        expect(c.problems).toEqual([]);
        expect(c.model?.sources.find((x) => x.alias === 'tp')?.filters.map((f) => f.text)).toEqual(['tp.active = 1']);
    });
    it('flags outputs that still use a removed table', () => {
        const a = clone(s.original);
        a.from.splice(a.from.findIndex((f: {as: string}) => f.as === 'tp'), 1);
        const c = checkEdited(toSql(s, a), 'mariadb');
        expect(c.problems).toContain('Template → tp.ref');
    });
    it('adds an output column', () => {
        const a = clone(s.original);
        a.columns.push({expr: parseSelectItem(s, '`t`.`value1` * `t`.`value2`'), as: 'Amount'});
        expect(toSql(s, a)).toContain('`t`.`value1` * `t`.`value2` AS `Amount`');
    });
    it('rejects a broken fragment without touching the statement', () => {
        expect(() => parseCondition(s, 'a.x = = 1')).toThrow();
    });
});

describe('PostgreSQL statements', () => {
    const s = session('pg_orders.sql', 'postgresql');
    it('CREATE OR REPLACE when the columns are kept', () => {
        const st = buildStatement(s, s.original, 'SELECT 1', {schema: 'public', name: 'v', materialized: false}, false);
        expect(st.sql).toBe('CREATE OR REPLACE VIEW "public"."v" AS\nSELECT 1;\n');
    });
    it('warns when a column is renamed, and offers DROP + CREATE', () => {
        const a = clone(s.original);
        a.columns[0].as = 'customer';
        expect(buildStatement(s, a, 'SELECT 1', {schema: 'public', name: 'v'}, false).warnings).toContain('stmt.pgColumns');
        expect(buildStatement(s, a, 'SELECT 1', {schema: 'public', name: 'v'}, true).sql).toBe('DROP VIEW "public"."v";\nCREATE VIEW "public"."v" AS\nSELECT 1;\n');
    });
    it('UNION views are view-only', () => {
        expect(startEdit(read('corpus/p05_intersect.postgresql.sql'), 'postgresql')).toEqual({error: 'setOperation'});
    });
});

describe('new view statement', () => {
    it('makes CREATE VIEW with the new name and no definer (MariaDB)', () => {
        const s = startEdit('SELECT a FROM t', 'mariadb') as any;
        const st = buildNewViewStatement(s, 'SELECT a FROM t', {schema: 'db', name: 'v', definer: 'x@%', security: 'DEFINER', checkOption: 'NONE', algorithm: 'UNDEFINED'}, 'v_new');
        expect(st.sql).toBe('CREATE SQL SECURITY DEFINER VIEW `db`.`v_new` AS\nSELECT a FROM t;\n');
        expect(buildNewViewStatement(s, 'SELECT 1', {schema: 'db', name: 'v'}, 'v').warnings).toEqual(['stmt.newNameSame']);
        expect(buildNewViewStatement(s, 'SELECT 1', {schema: 'db', name: 'v'}, 'other.w').sql).toContain('`other`.`w`');
    });
    it('PostgreSQL', () => {
        const s = startEdit('SELECT a FROM t', 'postgresql') as any;
        expect(buildNewViewStatement(s, 'SELECT a FROM t;', {schema: 'public', name: 'v'}, 'v2').sql).toBe('CREATE VIEW "public"."v2" AS\nSELECT a FROM t;\n');
    });
});
