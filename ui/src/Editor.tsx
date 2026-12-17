// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// The Edit tab: a form over the view's SELECT. Every change is checked on
// its own, applied to a copy of the statement, and the resulting
// CREATE OR REPLACE VIEW is shown on the right, ready to copy and run.

import {useEffect, useMemo, useRef, useState} from 'react';
import type {CSSProperties, ReactNode} from 'react';
import {format as formatSql} from 'sql-formatter';
import {
    JOIN_TYPES,
    buildNewViewStatement,
    buildStatement,
    checkEdited,
    clone,
    exprText,
    groupByText,
    limitTextOf,
    orderByText,
    parseCondition,
    parseGroupBy,
    parseLimit,
    parseOrderBy,
    parseSelectItem,
    parseTableRef,
    quoteIdent,
    findPicked,
    toggleColumn,
    toSql,
} from './edit';
import {useColumns} from './columns';
import {SuggestField} from './suggest';
import type {Hints} from './suggest';
import type {ColumnInfo, TableRef} from './fetchViewSql';
import type {EditSession} from './edit';
import type {ViewDetails} from './fetchViewSql';
import type {QueryModel} from './model';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ast = any;
type T = (key: string, vars?: Record<string, unknown>) => string;

const C = {
    panel: 'var(--bg-elevated, #ffffff)',
    bg: 'var(--bg-base, #f7f8fa)',
    text: 'var(--text-primary, #1f2328)',
    muted: 'var(--text-muted, #6b7280)',
    border: 'var(--border-default, #d0d7de)',
    accent: 'var(--accent-primary, #2563eb)',
    mono: 'var(--font-mono, ui-monospace, Consolas, monospace)',
    error: '#dc2626',
    warn: '#b45309',
};

export interface EditState {
    ast: Ast;
    sql: string;
    model: QueryModel | null;
    problems: string[];
}

export function Editor(props: {
    session: EditSession;
    name: string;
    details: ViewDetails;
    state: EditState | null;
    onChange: (state: EditState | null) => void;
    onCopy: (text: string) => void;
    onSave?: (name: string, data: Blob, mime: string) => void;
    onShowDiagram: () => void;
    t: T;
}) {
    const {session, t} = props;
    const ast: Ast = props.state?.ast ?? session.original;
    const [dropAndCreate, setDropAndCreate] = useState(false);
    const [copied, setCopied] = useState<'new' | 'edit' | null>(null);
    const [mode, setMode] = useState<'new' | 'edit'>('edit');
    const [newName, setNewName] = useState(`${props.name}_new`);
    const timer = useRef<number | undefined>(undefined);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const apply = (mutate: (next: Ast) => void) => {
        const next = clone(ast);
        mutate(next);
        const sql = toSql(session, next);
        const check = checkEdited(sql, session.dialect);
        props.onChange({ast: next, sql, model: check.model, problems: check.problems});
    };

    const body = props.state ? props.state.sql : toSql(session, session.original);
    const pretty = useMemo(() => {
        try {
            return formatSql(body, {language: session.dialect === 'postgresql' ? 'postgresql' : 'mariadb', keywordCase: 'upper'});
        } catch {
            return body;
        }
    }, [body, session.dialect]);
    const info = {name: props.name, ...props.details};
    const editStatement = buildStatement(session, ast, pretty, info, dropAndCreate);
    const newStatement = buildNewViewStatement(session, pretty, info, newName);
    const statement = mode === 'new' ? newStatement : editStatement;
    const copy = (which: 'new' | 'edit') => {
        props.onCopy((which === 'new' ? newStatement : editStatement).sql);
        setMode(which);
        setCopied(which);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(null), 1500);
    };
    const copyStyle = (which: 'new' | 'edit'): CSSProperties =>
        copied === which
            ? {...button, background: '#16a34a', borderColor: '#16a34a', color: '#fff'}
            : mode === which
              ? {...button, background: C.accent, borderColor: C.accent, color: '#fff'}
              : {...button, borderColor: C.accent, color: C.accent};

    const from: Ast[] = Array.isArray(ast.from) ? ast.from : [];
    const columns: Ast[] = Array.isArray(ast.columns) ? ast.columns : [];
    const nameOf = (f: Ast) => {
        if (f.expr?.ast || f.expr?.type === 'select') return `(${t('node.subquery')})`;
        return [f.db, f.table].filter(Boolean).map(String).join('.');
    };
    const aliasOf = (f: Ast) => (f.as ? String(typeof f.as === 'string' ? f.as : f.as.value ?? '') : String(f.table ?? ''));
    const colName = (c: Ast) => (c.as ? String(typeof c.as === 'string' ? c.as : c.as.value ?? '') : '');
    const refOf = (f: Ast): TableRef | null => (f.table && !(f.expr?.ast || f.expr?.type === 'select') ? {schema: f.db ? String(f.db) : null, name: String(f.table)} : null);

    const catalog = useColumns();
    const refsKey = from.map((f) => JSON.stringify(refOf(f))).join('|');
    useEffect(() => {
        const refs = from.map(refOf).filter((r): r is TableRef => !!r);
        if (refs.length) catalog.ensure(refs);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refsKey, catalog.ensure]);
    const hints: Hints = useMemo(() => {
        const cols = new Map<string, string[]>();
        for (const f of from) {
            const r = refOf(f);
            const list = r ? catalog.get(r) : undefined;
            if (list) cols.set(aliasOf(f).toLowerCase(), list.map((c) => c.name));
        }
        return {aliases: from.map(aliasOf), columns: cols};
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refsKey, catalog.get]);
    const quote = (n: string) => quoteIdent(session.dialect, n);
    const onlyTable = from.length === 1;

    return (
        <div style={{flex: 1, display: 'flex', gap: 8, minHeight: 0}}>
            <div style={{flex: 1, minWidth: 0, overflow: 'auto', border: `1px solid ${C.border}`, borderRadius: 6, padding: 12, background: C.panel, fontSize: 12}}>
                {session.lossy && <Note color={C.warn}>{t('edit.lossy')}</Note>}
                <Note color={C.muted}>{t('edit.intro')}</Note>

                <H>{t('edit.tables')}</H>
                {from.map((f, i) => (
                    <Row key={`${i}-${aliasOf(f)}`}>
                        <div style={{display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap'}}>
                            {i === 0 ? (
                                <span style={{...pill, background: '#2563eb'}}>FROM</span>
                            ) : (
                                <select
                                    value={String(f.join ?? 'INNER JOIN').toUpperCase().replace(' OUTER', '')}
                                    onChange={(e) =>
                                        apply((n) => {
                                            n.from[i].join = e.target.value;
                                            if (e.target.value === 'CROSS JOIN') n.from[i].on = null;
                                        })
                                    }
                                    style={field}
                                    aria-label={t('edit.joinType', {alias: aliasOf(f)})}
                                >
                                    {JOIN_TYPES.filter((j) => j !== 'FULL JOIN' || session.dialect === 'postgresql').map((j) => (
                                        <option key={j} value={j}>
                                            {j}
                                        </option>
                                    ))}
                                </select>
                            )}
                            <b style={{fontFamily: C.mono}}>{aliasOf(f)}</b>
                            <span style={{color: C.muted, fontFamily: C.mono}}>{nameOf(f)}</span>
                            <span style={{flex: 1}} />
                            {i > 0 && (
                                <button type="button" style={iconButton} title={t('edit.removeTable')} aria-label={t('edit.removeTable')} onClick={() => apply((n) => n.from.splice(i, 1))}>
                                    ✕
                                </button>
                            )}
                        </div>
                        {i > 0 && String(f.join ?? '').toUpperCase() !== 'CROSS JOIN' && !Array.isArray(f.using) && (
                            <Field
                                label="ON"
                                value={exprText(session, f.on)}
                                hints={hints}
                                quote={quote}
                                multiline
                                onCommit={(text) => {
                                    const cond = parseCondition(session, text);
                                    apply((n) => {
                                        n.from[i].on = cond;
                                    });
                                }}
                                t={t}
                            />
                        )}
                        {Array.isArray(f.using) && <div style={{color: C.muted, fontFamily: C.mono, marginTop: 4}}>USING (…)</div>}
                        {refOf(f) && catalog.available && (
                            <ColumnPicker
                                alias={aliasOf(f)}
                                columns={catalog.get(refOf(f) as TableRef)}
                                failed={catalog.failed}
                                defaultOpen={from.length <= 4}
                                isPicked={(col) => findPicked(ast, aliasOf(f), col, onlyTable) >= 0}
                                onToggle={(col) => apply((n) => toggleColumn(session, n, aliasOf(f), col, onlyTable))}
                                t={t}
                            />
                        )}
                    </Row>
                ))}
                <AddTable session={session} t={t} hints={hints} quote={quote} onAdd={(entry) => apply((n) => n.from.push(entry))} />

                <H>{t('edit.columns')}</H>
                {columns.map((c, i) => (
                    <Row key={`${i}-${colName(c)}-${columns.length}`}>
                        <div style={{display: 'flex', gap: 6, alignItems: 'flex-start'}}>
                            <div style={{width: 150, flexShrink: 0}}>
                                <Field
                                    label={t('edit.name')}
                                    value={colName(c)}
                                    allowEmpty
                                    onCommit={(text) =>
                                        apply((n) => {
                                            n.columns[i].as = text.trim().replace(/^[`"]|[`"]$/g, '') || null;
                                        })
                                    }
                                    t={t}
                                />
                            </div>
                            <div style={{flex: 1, minWidth: 0}}>
                                <Field
                                    label={t('edit.expression')}
                                    value={exprText(session, c.expr ?? c)}
                                    hints={hints}
                                    quote={quote}
                                    onCommit={(text) => {
                                        const expr = parseSelectItem(session, text);
                                        apply((n) => {
                                            n.columns[i].expr = expr;
                                        });
                                    }}
                                    t={t}
                                />
                            </div>
                            <div style={{display: 'flex', gap: 2, paddingTop: 16}}>
                                <button type="button" style={iconButton} disabled={i === 0} title={t('edit.up')} aria-label={t('edit.up')} onClick={() => apply((n) => n.columns.splice(i - 1, 0, n.columns.splice(i, 1)[0]))}>
                                    ↑
                                </button>
                                <button type="button" style={iconButton} disabled={i === columns.length - 1} title={t('edit.down')} aria-label={t('edit.down')} onClick={() => apply((n) => n.columns.splice(i + 1, 0, n.columns.splice(i, 1)[0]))}>
                                    ↓
                                </button>
                                <button type="button" style={iconButton} disabled={columns.length === 1} title={t('edit.removeColumn')} aria-label={t('edit.removeColumn')} onClick={() => apply((n) => n.columns.splice(i, 1))}>
                                    ✕
                                </button>
                            </div>
                        </div>
                    </Row>
                ))}
                <AddColumn session={session} t={t} hints={hints} quote={quote} onAdd={(expr, as) => apply((n) => n.columns.push({expr, as: as || null}))} />

                <H>{t('edit.filters')}</H>
                <Field label="WHERE" hints={hints} quote={quote} value={exprText(session, ast.where)} multiline allowEmpty onCommit={(text) => {
                    const cond = text.trim() ? parseCondition(session, text) : null;
                    apply((n) => {
                        n.where = cond;
                    });
                }} t={t} />
                <Field label="GROUP BY" hints={hints} quote={quote} value={groupByText(session, ast)} allowEmpty onCommit={(text) => {
                    const g = text.trim() ? parseGroupBy(session, text) : null;
                    apply((n) => {
                        n.groupby = g;
                    });
                }} t={t} />
                <Field label="HAVING" hints={hints} quote={quote} value={exprText(session, ast.having)} allowEmpty onCommit={(text) => {
                    const h = text.trim() ? parseCondition(session, text) : null;
                    apply((n) => {
                        n.having = h;
                    });
                }} t={t} />
                <Field label="ORDER BY" hints={hints} quote={quote} value={orderByText(session, ast.orderby)} allowEmpty onCommit={(text) => {
                    const o = text.trim() ? parseOrderBy(session, text) : null;
                    apply((n) => {
                        n.orderby = o;
                    });
                }} t={t} />
                <Field label="LIMIT" value={limitTextOf(ast)} allowEmpty onCommit={(text) => {
                    const l = text.trim() ? parseLimit(session, text) : null;
                    apply((n) => {
                        n.limit = l;
                    });
                }} t={t} />
                <label style={{display: 'flex', gap: 6, alignItems: 'center', marginTop: 8}}>
                    <input type="checkbox" checked={!!ast.distinct} onChange={(e) => apply((n) => {
                        n.distinct = e.target.checked ? 'DISTINCT' : null;
                    })} />
                    SELECT DISTINCT
                </label>
            </div>

            <div style={{width: '42%', minWidth: 320, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0}}>
                <div style={{display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center'}}>
                    <b style={{fontSize: 13}}>{props.state ? t('edit.changed') : t('edit.unchanged')}</b>
                    <span style={{flex: 1}} />
                    <button type="button" style={button} disabled={!props.state} onClick={() => props.onChange(null)}>
                        {t('edit.reset')}
                    </button>
                    <button type="button" style={button} disabled={!props.state?.model} onClick={props.onShowDiagram}>
                        {t('edit.showDiagram')}
                    </button>
                    {props.onSave && (
                        <button type="button" style={button} onClick={() => props.onSave?.(mode === 'new' ? `${newName.trim().replace(/[^\w.-]+/g, '_') || 'new_view'}.sql` : `${props.name}-edited.sql`, new Blob([statement.sql], {type: 'text/plain'}), 'text/plain')}>
                            {t('actions.saveSql')}
                        </button>
                    )}
                </div>
                <div style={{display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center'}}>
                    <button type="button" style={copyStyle('new')} onClick={() => copy('new')} title={t('edit.copyNewHint')}>
                        {copied === 'new' ? `✓ ${t('actions.copied')}` : t('edit.copyNew')}
                    </button>
                    <button type="button" style={copyStyle('edit')} onClick={() => copy('edit')} title={t('edit.copyEditHint')}>
                        {copied === 'edit' ? `✓ ${t('actions.copied')}` : t('edit.copyEdit')}
                    </button>
                </div>
                <div style={{display: 'flex', gap: 6, alignItems: 'center', fontSize: 12}} role="radiogroup" aria-label={t('edit.showStatement')}>
                    <span style={{color: C.muted}}>{t('edit.showStatement')}</span>
                    <button type="button" role="radio" aria-checked={mode === 'new'} style={mode === 'new' ? {...button, background: C.bg, fontWeight: 700} : button} onClick={() => setMode('new')}>
                        {t('edit.modeNew')}
                    </button>
                    <button type="button" role="radio" aria-checked={mode === 'edit'} style={mode === 'edit' ? {...button, background: C.bg, fontWeight: 700} : button} onClick={() => setMode('edit')}>
                        {t('edit.modeEdit')}
                    </button>
                </div>
                {mode === 'new' && (
                    <label style={{display: 'flex', gap: 6, alignItems: 'center', fontSize: 12}}>
                        <span style={{whiteSpace: 'nowrap'}}>{t('edit.newName')}</span>
                        <input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} spellCheck={false} style={{...field, flex: 1, fontFamily: C.mono}} />
                    </label>
                )}
                {mode === 'edit' && session.dialect === 'postgresql' && !props.details.materialized && (
                    <label style={{display: 'flex', gap: 6, alignItems: 'center', fontSize: 12}}>
                        <input type="checkbox" checked={dropAndCreate} onChange={(e) => setDropAndCreate(e.target.checked)} />
                        {t('edit.dropAndCreate')}
                    </label>
                )}
                {props.state?.problems.map((p) => (
                    <Note key={p} color={C.error}>
                        {t('edit.problem', {what: p})}
                    </Note>
                ))}
                {statement.warnings.map((w) => (
                    <Note key={w} color={C.warn}>
                        {t(w, {definer: props.details.definer ?? ''})}
                    </Note>
                ))}
                <pre style={{margin: 0, flex: 1, overflow: 'auto', padding: 10, fontSize: 12, fontFamily: C.mono, border: `1px solid ${C.border}`, borderRadius: 6, background: C.bg, whiteSpace: 'pre'}}>
                    {statement.sql}
                </pre>
                <Note color={C.muted}>{t('edit.howToRun')}</Note>
            </div>
        </div>
    );
}

function Field(props: {label: string; value: string; onCommit: (text: string) => void; multiline?: boolean; allowEmpty?: boolean; hints?: Hints; quote?: (n: string) => string; t: T}) {
    const [text, setText] = useState(props.value);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        setText(props.value);
        setError(null);
    }, [props.value]);
    const commit = () => {
        if (text === props.value) return setError(null);
        if (!text.trim() && !props.allowEmpty) return setError(props.t('edit.required'));
        try {
            props.onCommit(text);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };
    const style: CSSProperties = {...field, width: '100%', boxSizing: 'border-box', fontFamily: C.mono, borderColor: error ? C.error : undefined};
    return (
        <label style={{display: 'block', marginTop: 6}}>
            <span style={{display: 'block', fontSize: 10.5, fontWeight: 700, color: C.muted, marginBottom: 2}}>{props.label}</span>
            <SuggestField
                value={text}
                onChange={setText}
                onBlur={commit}
                hints={props.hints}
                quote={props.quote ?? ((n) => n)}
                multiline={props.multiline}
                rows={Math.min(6, Math.max(1, Math.ceil(text.length / 70)))}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && (!props.multiline || e.ctrlKey || e.metaKey)) commit();
                    if (e.key === 'Escape') e.stopPropagation();
                }}
                style={props.multiline ? {...style, resize: 'vertical'} : style}
            />
            {error && <span style={{color: C.error, fontSize: 11}}>{props.t('edit.invalid', {message: error})}</span>}
        </label>
    );
}

function AddTable({session, t, hints, quote, onAdd}: {session: EditSession; t: T; hints: Hints; quote: (n: string) => string; onAdd: (entry: Ast) => void}) {
    const catalog = useColumns();
    const [open, setOpen] = useState(false);
    const [table, setTable] = useState('');
    const [alias, setAlias] = useState('');
    const [join, setJoin] = useState<string>('LEFT JOIN');
    const [on, setOn] = useState('');
    const [error, setError] = useState<string | null>(null);
    // The table being added, so its columns can be suggested in ON too.
    const newRef: TableRef | null = (() => {
        const parts = table.trim().split('.').map((p) => p.replace(/^[`"]|[`"]$/g, ''));
        if (!parts[0]) return null;
        return parts.length >= 2 ? {schema: parts[parts.length - 2], name: parts[parts.length - 1]} : {schema: null, name: parts[0]};
    })();
    const newAlias = alias.trim() || newRef?.name || '';
    const newCols = newRef ? catalog.get(newRef) : undefined;
    const onHints: Hints = newAlias
        ? {aliases: [...hints.aliases, newAlias], columns: new Map([...hints.columns, ...(newCols ? [[newAlias.toLowerCase(), newCols.map((c) => c.name)] as [string, string[]]] : [])])}
        : hints;
    if (!open)
        return (
            <button type="button" style={{...button, marginTop: 6}} onClick={() => setOpen(true)}>
                + {t('edit.addTable')}
            </button>
        );
    const add = () => {
        try {
            const ref = parseTableRef(session, `${table}${alias.trim() ? ` ${alias.trim()}` : ''}`);
            const entry: Ast = {...ref, join};
            if (join !== 'CROSS JOIN') {
                if (!on.trim()) throw new Error(t('edit.onRequired'));
                entry.on = parseCondition(session, on);
            }
            onAdd(entry);
            setOpen(false);
            setTable('');
            setAlias('');
            setOn('');
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };
    return (
        <Row>
            <div style={{display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center'}}>
                <select value={join} onChange={(e) => setJoin(e.target.value)} style={field}>
                    {JOIN_TYPES.filter((j) => j !== 'FULL JOIN' || session.dialect === 'postgresql').map((j) => (
                        <option key={j}>{j}</option>
                    ))}
                </select>
                <input placeholder={t('edit.tablePlaceholder')} value={table} onChange={(e) => setTable(e.target.value)} onBlur={() => newRef && catalog.ensure([newRef])} style={{...field, flex: 2, minWidth: 140, fontFamily: C.mono}} />
                <input placeholder={t('edit.aliasPlaceholder')} value={alias} onChange={(e) => setAlias(e.target.value)} style={{...field, width: 80, fontFamily: C.mono}} />
            </div>
            {join !== 'CROSS JOIN' && (
                <SuggestField
                    placeholder="ON …"
                    value={on}
                    onChange={setOn}
                    hints={onHints}
                    quote={quote}
                    multiline
                    rows={2}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape') e.stopPropagation();
                    }}
                    style={{...field, width: '100%', boxSizing: 'border-box', marginTop: 6, fontFamily: C.mono}}
                />
            )}
            {error && <div style={{color: C.error, fontSize: 11}}>{t('edit.invalid', {message: error})}</div>}
            <div style={{display: 'flex', gap: 6, marginTop: 6}}>
                <button type="button" style={button} onClick={add} disabled={!table.trim()}>
                    {t('edit.add')}
                </button>
                <button type="button" style={button} onClick={() => setOpen(false)}>
                    {t('edit.cancel')}
                </button>
            </div>
        </Row>
    );
}

function AddColumn({session, t, hints, quote, onAdd}: {session: EditSession; t: T; hints: Hints; quote: (n: string) => string; onAdd: (expr: Ast, as: string) => void}) {
    const [expr, setExpr] = useState('');
    const [name, setName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const add = () => {
        try {
            onAdd(parseSelectItem(session, expr), name.trim());
            setExpr('');
            setName('');
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };
    return (
        <Row>
            <div style={{display: 'flex', gap: 6, alignItems: 'center'}}>
                <input placeholder={t('edit.name')} value={name} onChange={(e) => setName(e.target.value)} style={{...field, width: 150, fontFamily: C.mono}} />
                <SuggestField
                    placeholder={t('edit.expressionPlaceholder')}
                    value={expr}
                    onChange={setExpr}
                    hints={hints}
                    quote={quote}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && expr.trim()) add();
                        if (e.key === 'Escape') e.stopPropagation();
                    }}
                    wrapStyle={{flex: 1}}
                    style={{...field, width: '100%', boxSizing: 'border-box', fontFamily: C.mono}}
                />
                <button type="button" style={button} onClick={add} disabled={!expr.trim()}>
                    + {t('edit.addColumn')}
                </button>
            </div>
            {error && <div style={{color: C.error, fontSize: 11}}>{t('edit.invalid', {message: error})}</div>}
        </Row>
    );
}

function ColumnPicker(props: {alias: string; columns: ColumnInfo[] | undefined; failed: string | null; defaultOpen: boolean; isPicked: (column: string) => boolean; onToggle: (column: string) => void; t: T}) {
    const {t} = props;
    const [open, setOpen] = useState(props.defaultOpen);
    const [filter, setFilter] = useState('');
    const cols = props.columns;
    const picked = cols ? cols.filter((c) => props.isPicked(c.name)).length : 0;
    const shown = cols ? cols.filter((c) => !filter || c.name.toLowerCase().includes(filter.toLowerCase())) : [];
    return (
        <div style={{marginTop: 6}}>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{...linkButton}}>
                {open ? '▾' : '▸'}{' '}
                {cols === undefined
                    ? props.failed
                        ? t('edit.columnsFailed')
                        : t('edit.columnsLoading')
                    : t('edit.pickColumns', {count: cols.length, picked})}
            </button>
            {open && cols && cols.length === 0 && <Note color={C.muted}>{t('edit.columnsNone')}</Note>}
            {open && cols && cols.length > 0 && (
                <div style={{marginTop: 4}}>
                    {cols.length > 12 && (
                        <input
                            placeholder={t('edit.filterColumns')}
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                            onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setFilter(''))}
                            style={{...field, width: 200, marginBottom: 4}}
                        />
                    )}
                    <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '2px 10px', maxHeight: 220, overflowY: 'auto'}}>
                        {shown.map((c) => {
                            const on = props.isPicked(c.name);
                            return (
                                <label key={c.name} title={`${props.alias}.${c.name}${c.type ? ` · ${c.type}` : ''}`} style={{display: 'flex', gap: 5, alignItems: 'center', fontFamily: C.mono, fontSize: 11.5, whiteSpace: 'nowrap', overflow: 'hidden', fontWeight: on ? 700 : 400}}>
                                    <input type="checkbox" checked={on} onChange={() => props.onToggle(c.name)} />
                                    <span style={{overflow: 'hidden', textOverflow: 'ellipsis'}}>{c.name}</span>
                                </label>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}

const H = ({children}: {children: ReactNode}) => (
    <div style={{fontSize: 11, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.4, margin: '14px 0 4px'}}>{children}</div>
);
const Row = ({children}: {children: ReactNode}) => (
    <div style={{border: `1px solid ${C.border}`, borderRadius: 6, padding: 8, marginBottom: 6, background: C.bg}}>{children}</div>
);
const Note = ({children, color}: {children: ReactNode; color: string}) => (
    <div style={{color, fontSize: 11.5, marginBottom: 6, lineHeight: 1.4}}>{children}</div>
);

const field: CSSProperties = {fontSize: 12, padding: '4px 6px', borderRadius: 4, border: `1px solid ${C.border}`, background: C.panel, color: C.text};
const button: CSSProperties = {padding: '3px 10px', fontSize: 12, border: `1px solid ${C.border}`, borderRadius: 6, background: C.panel, color: C.text, cursor: 'pointer'};
const linkButton: CSSProperties = {padding: 0, border: 0, background: 'transparent', color: C.accent, fontSize: 11.5, cursor: 'pointer'};
const iconButton: CSSProperties = {...button, padding: '2px 7px'};
const pill: CSSProperties = {fontSize: 10, fontWeight: 700, color: '#fff', borderRadius: 8, padding: '2px 8px'};
