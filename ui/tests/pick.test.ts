import {describe, expect, it} from 'vitest';
import {findPicked, startEdit, toSql, toggleColumn} from '../src/edit';
import type {EditSession} from '../src/edit';
import {suggestionsFor} from '../src/suggest';

const session = (sql: string, d: 'mariadb' | 'postgresql') => startEdit(sql, d) as EditSession;

describe('column tick boxes', () => {
    it('adds and removes alias.column (MariaDB)', () => {
        const s = session('SELECT a.id, b.name FROM t a JOIN u b ON a.id = b.a_id', 'mariadb');
        const ast = JSON.parse(JSON.stringify(s.original));
        expect(findPicked(ast, 'a', 'id', false)).toBe(0);
        toggleColumn(s, ast, 'b', 'total', false);
        expect(toSql(s, ast)).toContain('`b`.`total`');
        toggleColumn(s, ast, 'b', 'id', false);
        expect(toSql(s, ast)).toContain('`b`.`id` AS `b_id`');
        toggleColumn(s, ast, 'a', 'id', false);
        expect(findPicked(ast, 'a', 'id', false)).toBe(-1);
        expect(toSql(s, ast)).not.toContain('`a`.`id`,');
    });
    it('works with PostgreSQL column shape and bare columns on one table', () => {
        const s = session('SELECT id, "name" FROM public.t', 'postgresql');
        const ast = JSON.parse(JSON.stringify(s.original));
        expect(findPicked(ast, 't', 'name', true)).toBe(1);
        toggleColumn(s, ast, 't', 'amount', true);
        expect(toSql(s, ast)).toContain('"t"."amount"');
        toggleColumn(s, ast, 't', 'id', true);
        expect(findPicked(ast, 't', 'id', true)).toBe(-1);
    });
});

describe('suggestions', () => {
    const hints = {aliases: ['a', 'bills'], columns: new Map([['a', ['id', 'amount', 'Paid At']], ['bills', ['id', 'fk_a']]])};
    const q = (n: string) => `\`${n}\``;
    it('lists columns after alias.', () => {
        const r = suggestionsFor('x = a.', 6, hints, q);
        expect(r.items.map((i) => i.label)).toEqual(['id', 'amount', 'Paid At']);
        expect(r.items[2].insert).toBe('`Paid At`');
        expect(suggestionsFor('a.am', 4, hints, q).items.map((i) => i.label)).toEqual(['amount']);
    });
    it('lists aliases and alias.columns for a word', () => {
        const r = suggestionsFor('b', 1, hints, q);
        expect(r.items.map((i) => i.label)).toEqual(['bills.']);
        expect(suggestionsFor('am', 2, hints, q).items.map((i) => i.insert)).toEqual(['a.amount']);
    });
    it('stays quiet inside strings', () => {
        expect(suggestionsFor("x = 'am", 7, hints, q).items).toEqual([]);
    });
});
