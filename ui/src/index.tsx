// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// ViewSQLDiagram4Tabularis: shows how a SQL view is built. Three ways in:
//  - a View SQL Diagram button in the data grid toolbar,
//  - a "View SQL Diagram" item in the data grid's right-click menu,
//  - a view picker at the top of the Explorer, which needs no data loaded,
//  - a "View SQL Diagram" item in the Explorer's right-click menu on a view (Tabularis 0.37.0 and later).

import {copyText, defineSlot, saveFile, usePluginModal, usePluginQuery, usePluginToast, usePluginTranslation} from '@tabularis/plugin-api';
import {useEffect, useRef, useState} from 'react';
import type {CSSProperties, ReactNode} from 'react';
import en from '../../locales/en.json';
import {ViewDiagram} from './Diagram';
import {dialectForDriver, fetchTableColumns, fetchViewDetails, fetchViewSql, listViews} from './fetchViewSql';
import {parseView} from './model';

const PLUGIN_ID = 'viewsqldiagram4tabularis';

type Vars = Record<string, unknown>;
type Ctx = {tableName?: string | null; schema?: string | null; driver?: string | null; connectionId?: string | null} & Record<string, unknown>;

const lookup = (key: string): unknown =>
    key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), en);

/** Host translations first; the bundled English text when the host has none for a key. */
function useT() {
    const hostT = usePluginTranslation(PLUGIN_ID) as unknown as (key: string, vars?: Vars) => string;
    return (key: string, vars: Vars = {}) => {
        const out = hostT(key, vars);
        if (out && out !== key) return out;
        const text = lookup(key);
        if (typeof text !== 'string') return key;
        return text.replace(/{{\s*(\w+)\s*}}/g, (_, n: string) => String(vars[n] ?? ''));
    };
}

/** Runs onGone once its content unmounts, which is when the plugin modal closes. */
function CloseWith({onGone, children}: {onGone: () => void; children: ReactNode}) {
    const latest = useRef(onGone);
    latest.current = onGone;
    // Only on unmount: a new onGone from a context update must not count as closing.
    useEffect(() => () => latest.current(), []);
    return <>{children}</>;
}

/**
 * Reads a view's SQL, parses it and opens the diagram; shows a message when it can't.
 * onModalClosed runs when that modal closes (the Explorer menu uses it to close itself).
 */
function useDiagram(context: Ctx, onModalClosed?: () => void) {
    const t = useT();
    const {executeQuery} = usePluginQuery();
    const {openModal: openPluginModal, closeModal} = usePluginModal();
    const openModal = (options: Parameters<typeof openPluginModal>[0]) =>
        openPluginModal(onModalClosed ? {...options, content: <CloseWith onGone={onModalClosed}>{options.content}</CloseWith>} : options);
    const toast = usePluginToast();
    const [busy, setBusy] = useState(false);

    const show = (name: string, body: string, sql?: string) =>
        openModal({
            title: t('panel.title', {name}),
            size: 'xl',
            content: (
                <div style={{display: 'flex', flexDirection: 'column', gap: 12}}>
                    <div style={{fontSize: 13}}>{body}</div>
                    <div style={{fontSize: 12, opacity: 0.7}}>
                        {t('panel.context', {driver: context.driver ?? '?', schema: context.schema ?? '-'})}
                    </div>
                    {sql ? (
                        <pre style={{margin: 0, padding: 12, maxHeight: '60vh', overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', border: '1px solid currentColor', borderRadius: 6, opacity: 0.9}}>
                            {sql}
                        </pre>
                    ) : null}
                </div>
            ),
        });

    const open = async (name: string | null | undefined) => {
        if (!name) return show('', t('panel.noObject'));
        const dialect = dialectForDriver(context.driver);
        if (!dialect) return show(name, t('panel.unsupported', {driver: context.driver ?? '?'}));
        setBusy(true);
        try {
            const result = await fetchViewSql(executeQuery, dialect, name, context.schema);
            if (result.sql === null) return show(name, t('panel.notView', {name}));
            const details = dialect === 'sqlite' ? undefined : await fetchViewDetails(executeQuery, dialect, name, context.schema);
            let model;
            try {
                model = parseView(result.sql, dialect);
            } catch (e) {
                return show(name, t('panel.parseError', {message: e instanceof Error ? e.message : String(e)}), result.sql);
            }
            openModal({
                title: t('panel.title', {name}),
                size: 'xl',
                content: (
                    <ViewDiagram
                        name={name}
                        title={t('panel.title', {name})}
                        onClose={closeModal}
                        sql={result.sql}
                        dialect={dialect}
                        model={model}
                        details={details}
                        loadColumns={(tables) => fetchTableColumns(executeQuery, dialect, tables, context.schema)}
                        t={t}
                        onCopy={(text) => void copyText(text)}
                        onSave={(fileName, data, mimeType) =>
                            void saveFile({data, suggestedName: fileName, mimeType})
                                .then((saved) => {
                                    if (saved) void toast.showInfo(t('actions.saved', {name: fileName}));
                                })
                                .catch((e: unknown) => toast.showError(String(e)))
                        }
                    />
                ),
            });
        } catch (e) {
            show(name, t('panel.error', {message: e instanceof Error ? e.message : String(e)}));
        } finally {
            setBusy(false);
        }
    };
    return {t, open, busy, executeQuery};
}

const buttonStyle = (busy: boolean): CSSProperties => ({
    padding: '4px 10px',
    fontSize: '12px',
    border: '1px solid currentColor',
    borderRadius: '4px',
    background: 'transparent',
    color: 'inherit',
    cursor: busy ? 'wait' : 'pointer',
});

function GridEntry({context}: {context: Ctx}) {
    const {t, open, busy} = useDiagram(context);
    if (context.__tabularisSlot === 'data-grid.context-menu.items') {
        return (
            <button
                type="button"
                onClick={() => void open(context.tableName)}
                disabled={busy}
                style={{display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', fontSize: '13px', border: 0, background: 'transparent', color: 'inherit', cursor: busy ? 'wait' : 'pointer'}}
            >
                {t('menu.label')}
            </button>
        );
    }
    return (
        <button type="button" onClick={() => void open(context.tableName)} disabled={busy} title={t('toolbar.tooltip')} style={buttonStyle(busy)}>
            {t('toolbar.label')}
        </button>
    );
}

/** "View SQL Diagram" in the Explorer's right-click menu on a view. The menu stays open while the diagram is shown, as Tabularis asks. */
function ExplorerViewMenuItem({context}: {context: Ctx}) {
    const close = context.onClose;
    const onClose = typeof close === 'function' ? (close as () => void) : undefined;
    const {t, open, busy} = useDiagram(context, onClose);
    const name = typeof context.objectName === 'string' ? context.objectName : null;
    return (
        <button
            type="button"
            onClick={() => void open(name)}
            disabled={busy}
            style={{display: 'block', width: '100%', textAlign: 'left', padding: '6px 12px', fontSize: '13px', border: 0, background: 'transparent', color: 'inherit', cursor: busy ? 'wait' : 'pointer'}}
        >
            {busy ? t('menu.loading') : t('menu.label')}
        </button>
    );
}

function ExplorerPicker({context}: {context: Ctx}) {
    const {t, open, busy, executeQuery} = useDiagram(context);
    const [views, setViews] = useState<string[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [choice, setChoice] = useState('');
    const dialect = dialectForDriver(context.driver);

    const load = async () => {
        if (!dialect || !context.connectionId) return;
        setError(null);
        try {
            setViews(await listViews(executeQuery, dialect, context.schema));
        } catch (e) {
            setViews([]);
            setError(e instanceof Error ? e.message : String(e));
        }
    };
    useEffect(() => {
        setViews(null);
        setChoice('');
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [context.connectionId, context.schema, context.driver]);

    if (!dialect || !context.connectionId) return null;
    const field: CSSProperties = {fontSize: 12, padding: '3px 6px', borderRadius: 4, border: '1px solid var(--border-default, #ccc)', background: 'var(--bg-base, transparent)', color: 'inherit'};
    return (
        <div style={{display: 'flex', alignItems: 'center', gap: 6, fontSize: 12}} title={error ?? undefined}>
            <span style={{whiteSpace: 'nowrap', opacity: 0.8}}>{t('explorer.label')}</span>
            <select
                value={choice}
                disabled={busy || views === null}
                onChange={(e) => {
                    setChoice(e.target.value);
                    // Picking a view opens it straight away; Open stays for opening it again.
                    if (e.target.value) void open(e.target.value);
                }}
                style={{...field, flex: 1, minWidth: 0}}
            >
                <option value="">
                    {views === null ? t('explorer.loading') : error ? t('explorer.failed') : views.length ? t('explorer.pick', {count: views.length}) : t('explorer.none')}
                </option>
                {(views ?? []).map((v) => (
                    <option key={v} value={v}>
                        {v}
                    </option>
                ))}
            </select>
            <button type="button" disabled={!choice || busy} onClick={() => void open(choice)} style={buttonStyle(busy)}>
                {t('explorer.open')}
            </button>
            <button type="button" onClick={() => void load()} title={t('explorer.refresh')} style={{...buttonStyle(false), padding: '4px 6px'}}>
                ↻
            </button>
        </div>
    );
}

function Entry({context}: {context: Ctx}) {
    if (context.__tabularisSlot === 'explorer.connection.actions') return <ExplorerPicker context={context} />;
    if (context.__tabularisSlot === 'explorer.view.context-menu.items') return <ExplorerViewMenuItem context={context} />;
    return <GridEntry context={context} />;
}

const Slot = defineSlot('data-grid.toolbar.actions', ({context}) => <Entry context={context as unknown as Ctx} />);

export default Slot.component;
