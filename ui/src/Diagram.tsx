// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// The diagram panel: sources as boxes, joins as lines, output columns on
// the right, and a side panel with the details of what is selected.

import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {CSSProperties, ReactNode} from 'react';
import {format as formatSql} from 'sql-formatter';
import type {Dialect} from './fetchViewSql';
import {countTables} from './model';
import {ColumnsProvider, useColumns} from './columns';
import type {LoadColumns} from './columns';
import {startEdit} from './edit';
import {unwrapJoinParens} from './normalize';
import {Editor} from './Editor';
import type {EditState} from './Editor';
import type {ViewDetails} from './fetchViewSql';
import type {JoinEdge, QueryModel, Source, ViewModel} from './model';
import {HEADER, PAD, ROW, layoutQuery} from './layout';
import type {Layout, NodeBox} from './layout';

const MARGIN = 40;

type T = (key: string, vars?: Record<string, unknown>) => string;

const C = {
    bg: 'var(--bg-base, #f7f8fa)',
    panel: 'var(--bg-elevated, #ffffff)',
    text: 'var(--text-primary, #1f2328)',
    muted: 'var(--text-muted, #6b7280)',
    border: 'var(--border-default, #d0d7de)',
    accent: 'var(--accent-primary, #2563eb)',
    mono: 'var(--font-mono, ui-monospace, Consolas, monospace)',
};

const JOIN_COLORS: Record<string, string> = {
    FROM: '#2563eb',
    'LEFT JOIN': '#0891b2',
    'LEFT OUTER JOIN': '#0891b2',
    'RIGHT JOIN': '#ea580c',
    'RIGHT OUTER JOIN': '#ea580c',
    'FULL JOIN': '#9333ea',
    'FULL OUTER JOIN': '#9333ea',
    'INNER JOIN': '#16a34a',
    JOIN: '#16a34a',
    'CROSS JOIN': '#6b7280',
    WHERE: '#6b7280',
};

const SUBQUERY_COLOR = '#9333ea';
JOIN_COLORS.SELECT = SUBQUERY_COLOR;
JOIN_COLORS.HAVING = SUBQUERY_COLOR;

const KIND_COLORS: Record<Source['kind'], string> = {table: '#2563eb', subquery: '#9333ea', cte: '#c2410c'};

function joinColor(type: string): string {
    return JOIN_COLORS[type] ?? '#16a34a';
}

/** The short tag for how a source comes in: FROM, LEFT, INNER, WHERE (subquery)… */
function sourceTag(s: Source): string {
    if (s.joinType === 'FROM') return 'FROM';
    if (s.joinType.endsWith(' subquery')) return s.joinType.split(' ')[0];
    return shortJoin(s.joinType);
}

function shortJoin(type: string): string {
    return type.replace(' OUTER', '').replace(' JOIN', '') || type;
}

type Selection =
    | {kind: 'none'}
    | {kind: 'source'; alias: string}
    | {kind: 'edge'; index: number}
    | {kind: 'output'; index: number};

interface Crumb {
    label: string;
    model: ViewModel;
}

type ViewDiagramProps = {name: string; title?: string; sql: string; dialect: Dialect; model: ViewModel; t: T; onCopy: (text: string) => void; onSave?: (name: string, data: Blob, mime: string) => void; onClose?: () => void; details?: ViewDetails; loadColumns?: LoadColumns};

export function ViewDiagram(props: ViewDiagramProps) {
    return (
        <ColumnsProvider load={props.loadColumns}>
            <ViewDiagramBody {...props} />
        </ColumnsProvider>
    );
}

function ViewDiagramBody(props: ViewDiagramProps) {
    const {t} = props;
    const [inner, setInner] = useState<Crumb[]>([]);
    const [part, setPart] = useState(0);
    const [tab, setTab] = useState<'diagram' | 'sql' | 'edit'>('diagram');
    const session = useMemo(() => (props.details ? startEdit(props.sql, props.dialect) : null), [props.details, props.sql, props.dialect]);
    const [editState, setEditState] = useState<EditState | null>(null);
    const [showEdited, setShowEdited] = useState(true);
    const rootModel: ViewModel = editState?.model && showEdited ? editState.model : props.model;
    const stack: Crumb[] = [{label: props.name, model: rootModel}, ...inner];
    const setStack = (fn: (s: Crumb[]) => Crumb[]) => setInner(fn(stack).slice(1));
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef<number | undefined>(undefined);
    const current = stack[stack.length - 1].model;
    const query: QueryModel = current.kind === 'set' ? current.parts[Math.min(part, current.parts.length - 1)] : current;

    const formatted = useMemo(() => {
        try {
            // Without the extra parentheses MariaDB and PostgreSQL wrap around joins, so the
            // copied SQL also reads cleanly in other tools (PIVOT365's visual editor, for one).
            return formatSql(unwrapJoinParens(props.sql), {language: props.dialect === 'postgresql' ? 'postgresql' : 'mariadb', keywordCase: 'upper'});
        } catch {
            return props.sql;
        }
    }, [props.sql, props.dialect]);

    const drill = (label: string, model: ViewModel) => {
        setStack((s) => [...s, {label, model}]);
        setPart(0);
    };

    return (
        <div
            style={
                props.onClose
                    ? {position: 'fixed', inset: 0, zIndex: 10, display: 'flex', flexDirection: 'column', gap: 8, padding: 12, background: C.panel, color: C.text, fontFamily: 'var(--font-sans, Segoe UI, sans-serif)'}
                    : {display: 'flex', flexDirection: 'column', gap: 8, height: '76vh', minHeight: 420, color: C.text}
            }
        >
            {props.onClose && (
                <div style={{display: 'flex', alignItems: 'center', gap: 8}}>
                    <div style={{fontWeight: 700, fontSize: 15, flex: 1}}>{props.title ?? props.name}</div>
                    <button type="button" style={smallButton} onClick={props.onClose} title="Esc">
                        {t('actions.close')}
                    </button>
                </div>
            )}
            <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12}}>
                <Tabs
                    value={tab}
                    onChange={setTab}
                    items={[['diagram', t('tabs.diagram')], ['sql', t('tabs.sql')], ...(session ? [['edit', editState ? `${t('tabs.edit')} •` : t('tabs.edit')] as ['edit', string]] : [])]}
                />
                {tab === 'diagram' && editState?.model && (
                    <Tabs
                        value={showEdited ? 'edited' : 'original'}
                        onChange={(v) => {
                            setShowEdited(v === 'edited');
                            setInner([]);
                            setPart(0);
                        }}
                        items={[['edited', t('edit.viewEdited')], ['original', t('edit.viewOriginal')]]}
                    />
                )}
                {tab === 'diagram' && (
                    <span style={{display: 'flex', gap: 4, alignItems: 'center'}}>
                        {stack.map((crumb, i) => (
                            <span key={i} style={{display: 'flex', gap: 4, alignItems: 'center'}}>
                                {i > 0 && <span style={{color: C.muted}}>›</span>}
                                <button
                                    type="button"
                                    style={linkButton(i === stack.length - 1)}
                                    onClick={() => {
                                        setStack((s) => s.slice(0, i + 1));
                                        setPart(0);
                                    }}
                                >
                                    {crumb.label}
                                </button>
                            </span>
                        ))}
                    </span>
                )}
                {tab === 'diagram' && current.kind === 'set' && (
                    <Tabs
                        value={String(part)}
                        onChange={(v) => setPart(Number(v))}
                        items={current.parts.map((_, i) => [String(i), i === 0 ? t('set.part', {n: 1}) : `${current.operators[i - 1]} · ${t('set.part', {n: i + 1})}`])}
                    />
                )}
                <span style={{flex: 1}} />
                {tab !== 'edit' && (<>
                <span style={{color: C.muted}}>{countTables(props.model) === 1 ? t('summary.table') : t('summary.tables', {count: countTables(props.model)})}</span>
                {props.onSave && (
                    <>
                        <button
                            type="button"
                            style={smallButton}
                            onClick={() => props.onSave?.(`${props.name}.sql`, new Blob([createViewSql(props.name, formatted, props.dialect)], {type: 'text/plain'}), 'text/plain')}
                        >
                            {t('actions.saveSql')}
                        </button>
                        <button
                            type="button"
                            style={smallButton}
                            disabled={tab !== 'diagram'}
                            onClick={() => {
                                const svg = exportSvg();
                                if (svg) props.onSave?.(`${props.name}${stack.length > 1 ? `-${stack[stack.length - 1].label}` : ''}.svg`, new Blob([svg], {type: 'image/svg+xml'}), 'image/svg+xml');
                            }}
                        >
                            {t('actions.exportSvg')}
                        </button>
                        <button
                            type="button"
                            style={smallButton}
                            disabled={tab !== 'diagram'}
                            onClick={() => {
                                const svg = exportSvg();
                                if (!svg) return;
                                void svgToPng(svg).then((png) =>
                                    props.onSave?.(`${props.name}${stack.length > 1 ? `-${stack[stack.length - 1].label}` : ''}.png`, png, 'image/png'),
                                );
                            }}
                        >
                            {t('actions.exportPng')}
                        </button>
                    </>
                )}
                <button
                    type="button"
                    style={copied ? {...smallButton, background: '#16a34a', borderColor: '#16a34a', color: '#fff', transition: 'background 0.2s'} : {...smallButton, transition: 'background 0.6s'}}
                    onClick={() => {
                        props.onCopy(formatted);
                        setCopied(true);
                        window.clearTimeout(copyTimer.current);
                        copyTimer.current = window.setTimeout(() => setCopied(false), 1500);
                    }}
                >
                    {copied ? `✓ ${t('actions.copied')}` : t('actions.copySql')}
                </button>
                </>)}
            </div>
            {tab === 'edit' && session ? (
                'error' in session ? (
                    <div style={{padding: 16, fontSize: 13, color: C.muted}}>{t(`edit.cannot.${session.error}`)}</div>
                ) : (
                    <Editor
                        session={session}
                        name={props.name}
                        details={props.details as ViewDetails}
                        state={editState}
                        onChange={(st) => {
                            setEditState(st);
                            setShowEdited(true);
                            setInner([]);
                            setPart(0);
                        }}
                        onCopy={props.onCopy}
                        onSave={props.onSave}
                        onShowDiagram={() => setTab('diagram')}
                        t={t}
                    />
                )
            ) : tab === 'sql' ? (
                <pre style={{margin: 0, flex: 1, overflow: 'auto', padding: 12, fontSize: 12, fontFamily: C.mono, border: `1px solid ${C.border}`, borderRadius: 6, background: C.bg}}>
                    {formatted}
                </pre>
            ) : (
                <QueryView key={`${stack.length}-${part}-${showEdited && editState ? 'e' : 'o'}`} model={query} t={t} onDrill={drill} />
            )}
        </div>
    );
}

function QueryView({model, t, onDrill}: {model: QueryModel; t: T; onDrill: (label: string, model: ViewModel) => void}) {
    const columns = useColumns();
    const [open, setOpen] = useState<Set<string>>(new Set());
    const expanded = useMemo(() => {
        const m = new Map<string, string[]>();
        for (const s of model.sources) {
            if (!open.has(s.alias) || s.kind !== 'table') continue;
            const all = columns.get({schema: s.schema, name: s.name});
            if (all?.length) m.set(s.alias, all.map((c) => c.name));
        }
        return m;
    }, [model, open, columns]);
    const pending = useMemo(
        () => new Set(model.sources.filter((s) => open.has(s.alias) && s.kind === 'table' && !columns.get({schema: s.schema, name: s.name}) && !columns.failed).map((s) => s.alias)),
        [model, open, columns],
    );
    const toggle = (s: Source) => {
        setOpen((prev) => {
            const next = new Set(prev);
            if (next.has(s.alias)) next.delete(s.alias);
            else {
                next.add(s.alias);
                columns.ensure([{schema: s.schema, name: s.name}]);
            }
            return next;
        });
    };
    const layout = useMemo(() => layoutQuery(model, expanded), [model, expanded]);
    const [sel, setSel] = useState<Selection>({kind: 'none'});
    const [hoverOut, setHoverOut] = useState<number | null>(null);
    return (
        <div style={{flex: 1, display: 'flex', gap: 8, minHeight: 0}}>
            <Canvas layout={layout} model={model} sel={sel} setSel={setSel} hoverOut={hoverOut} setHoverOut={setHoverOut} t={t} onDrill={onDrill} onToggleColumns={columns.available ? toggle : undefined} pending={pending} />
            <Details model={model} sel={sel} t={t} onDrill={onDrill} />
        </div>
    );
}

function Canvas(props: {
    layout: Layout;
    model: QueryModel;
    sel: Selection;
    setSel: (s: Selection) => void;
    hoverOut: number | null;
    setHoverOut: (i: number | null) => void;
    t: T;
    onDrill: (label: string, model: ViewModel) => void;
    onToggleColumns?: (s: Source) => void;
    pending: Set<string>;
}) {
    const {layout, model, sel, setSel, t} = props;
    const box = useRef<HTMLDivElement>(null);
    const svgRef = useRef<SVGSVGElement>(null);
    const [k, setK] = useState(1);
    const kRef = useRef(1);
    kRef.current = k;
    // A content point that must stay under a screen point after a zoom.
    const anchor = useRef<{cx: number; cy: number; sx: number; sy: number} | null>(null);
    const drag = useRef<{x: number; y: number; sl: number; st: number; moved: boolean} | null>(null);

    const zoomTo = (next: number, sx?: number, sy?: number) => {
        const el = box.current;
        const svg = svgRef.current;
        if (!el || !svg) return;
        const nk = Math.min(6, Math.max(0.05, next));
        const r = el.getBoundingClientRect();
        const px = sx ?? r.left + r.width / 2;
        const py = sy ?? r.top + r.height / 2;
        const sr = svg.getBoundingClientRect();
        anchor.current = {cx: (px - sr.left) / kRef.current, cy: (py - sr.top) / kRef.current, sx: px, sy: py};
        setK(nk);
    };
    useLayoutEffect(() => {
        const a = anchor.current;
        const el = box.current;
        const svg = svgRef.current;
        if (!a || !el || !svg) return;
        anchor.current = null;
        const sr = svg.getBoundingClientRect();
        el.scrollLeft += sr.left + a.cx * k - a.sx;
        el.scrollTop += sr.top + a.cy * k - a.sy;
    }, [k]);

    const fit = (readable = false) => {
        const el = box.current;
        if (!el) return;
        const w = el.clientWidth - 2 * MARGIN;
        const h = el.clientHeight - 2 * MARGIN;
        const whole = Math.min(1.5, Math.max(0.05, Math.min(w / layout.width, h / layout.height)));
        // On open, keep the text readable and let the scrollbars do the rest.
        setK(readable ? Math.max(whole, 0.8) : whole);
        anchor.current = null;
        if (readable) el.scrollTop = 0;
    };
    useEffect(() => {
        fit(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [layout]);

    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            // Plain wheel scrolls (the scrollbars); Ctrl+wheel or pinch zooms.
            if (!e.ctrlKey) return;
            e.preventDefault();
            zoomTo(kRef.current * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
        };
        el.addEventListener('wheel', onWheel, {passive: false});
        return () => el.removeEventListener('wheel', onWheel);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const byAlias = useMemo(() => new Map(layout.nodes.map((n) => [n.source.alias, n])), [layout]);

    // What to highlight.
    const activeOut = props.hoverOut ?? (sel.kind === 'output' ? sel.index : null);
    const hotAliases = new Set<string>();
    const hotColumns = new Set<string>();
    const hotEdges = new Set<number>();
    const hotOutputs = new Set<number>();
    if (activeOut !== null) {
        for (const r of model.outputs[activeOut]?.sources ?? []) {
            if (r.alias) {
                hotAliases.add(r.alias);
                hotColumns.add(`${r.alias}.${r.column}`);
            }
        }
        hotOutputs.add(activeOut);
    } else if (sel.kind === 'source') {
        hotAliases.add(sel.alias);
        model.edges.forEach((e, i) => {
            if (e.from === sel.alias || e.to === sel.alias) {
                hotEdges.add(i);
                hotAliases.add(e.from);
                hotAliases.add(e.to);
            }
        });
        model.outputs.forEach((o, i) => {
            if (o.sources.some((r) => r.alias === sel.alias)) hotOutputs.add(i);
        });
    } else if (sel.kind === 'edge') {
        const e = model.edges[sel.index];
        hotEdges.add(sel.index);
        if (e) {
            hotAliases.add(e.from);
            hotAliases.add(e.to);
        }
    }
    const dimming = hotAliases.size > 0 || hotEdges.size > 0 || hotOutputs.size > 0;

    // Lineage lines: per output row when one is active, else one faint line per feeding source.
    const lineage: {d: string; hot: boolean}[] = [];
    const out = layout.output;
    if (activeOut !== null) {
        for (const r of model.outputs[activeOut]?.sources ?? []) {
            const node = r.alias ? byAlias.get(r.alias) : undefined;
            if (!node) continue;
            const row = node.rows.find((rw) => rw.column === r.column);
            const y1 = row ? row.y : node.y + HEADER / 2;
            lineage.push({d: curve(node.x + node.width, y1, out.x, out.rows[activeOut].y), hot: true});
        }
    } else {
        const feeding = new Set(model.outputs.flatMap((o) => o.sources.map((r) => r.alias)));
        for (const node of layout.nodes) {
            if (!feeding.has(node.source.alias)) continue;
            const hot = sel.kind === 'source' && sel.alias === node.source.alias;
            lineage.push({d: curve(node.x + node.width, node.y + HEADER / 2, out.x, out.y + HEADER / 2), hot});
        }
    }

    return (
        <div style={{flex: 1, position: 'relative', minWidth: 0, minHeight: 0, border: `1px solid ${C.border}`, borderRadius: 6, background: C.bg}}>
        <div
            ref={box}
            tabIndex={0}
            role="group"
            aria-label={t('a11y.canvas')}
            onKeyDown={(e) => {
                if (e.key === '+' || e.key === '=') zoomTo(k * 1.25);
                else if (e.key === '-' || e.key === '_') zoomTo(k * 0.8);
                else if (e.key === '0') fit();
                else if (e.key === '1') zoomTo(1);
                else return;
                e.preventDefault();
            }}
            style={{position: 'absolute', inset: 0, overflow: 'auto', cursor: 'grab', userSelect: 'none', outlineOffset: -2}}
            onMouseDown={(e) => {
                const el = box.current;
                if (!el) return;
                // Leave the scrollbars to the browser.
                if (e.clientX - el.getBoundingClientRect().left >= el.clientWidth || e.clientY - el.getBoundingClientRect().top >= el.clientHeight) return;
                drag.current = {x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop, moved: false};
            }}
            onMouseMove={(e) => {
                const d = drag.current;
                const el = box.current;
                if (!d || !el) return;
                const dx = e.clientX - d.x;
                const dy = e.clientY - d.y;
                if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
                el.scrollLeft = d.sl - dx;
                el.scrollTop = d.st - dy;
            }}
            onMouseUp={(e) => {
                const d = drag.current;
                drag.current = null;
                const tag = (e.target as Element).tagName.toLowerCase();
                if (d && !d.moved && (tag === 'svg' || tag === 'div')) setSel({kind: 'none'});
            }}
            onMouseLeave={() => {
                drag.current = null;
            }}
        >
            <div style={{minWidth: '100%', minHeight: '100%', width: 'max-content', display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
            <svg ref={svgRef} data-vd-canvas="" data-w={layout.width} data-h={layout.height} xmlns="http://www.w3.org/2000/svg" width={layout.width * k} height={layout.height * k} style={{display: 'block', margin: MARGIN, flexShrink: 0}}>
                <defs>
                    <marker id="vd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                        <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
                    </marker>
                </defs>
                <g transform={`scale(${k})`}>
                    {lineage.map((l, i) => (
                        <path key={`l${i}`} d={l.d} fill="none" stroke={l.hot ? '#f59e0b' : C.muted} strokeOpacity={l.hot ? 0.9 : 0.18} strokeWidth={l.hot ? 2 : 1} />
                    ))}
                    {layout.edges.map((ep) => {
                        const e = model.edges[ep.index];
                        const hot = hotEdges.has(ep.index);
                        const color = joinColor(e.joinType);
                        const mid = ep.points[Math.floor(ep.points.length / 2)];
                        return (
                            <g
                                key={`e${ep.index}`}
                                style={{cursor: 'pointer'}}
                                opacity={dimming && !hot ? 0.25 : 1}
                                onMouseDown={(ev) => ev.stopPropagation()}
                                onClick={() => setSel({kind: 'edge', index: ep.index})}
                                tabIndex={0}
                                role="button"
                                aria-label={`${e.from} ${e.joinType} ${e.to}: ${e.conditions.join(' AND ')}`}
                                onKeyDown={(ev) => activate(ev, () => setSel({kind: 'edge', index: ep.index}))}
                            >
                                <title>{`${e.joinType}\n${e.conditions.join('\nAND ')}`}</title>
                                <path d={polyline(ep.points)} fill="none" stroke="transparent" strokeWidth={12} />
                                <path d={polyline(ep.points)} fill="none" stroke={color} strokeWidth={hot ? 2.5 : 1.5} strokeDasharray={e.origin !== 'ON' ? '5 4' : undefined} markerEnd="url(#vd-arrow)" />
                                <rect x={mid.x - 22} y={mid.y - 8} width={44} height={16} rx={8} fill={C.panel} stroke={color} />
                                <text x={mid.x} y={mid.y + 4} fontSize={9.5} textAnchor="middle" fill={color} fontWeight={600}>
                                    {shortJoin(e.joinType)}
                                    {e.conditions.length > 1 ? ` ×${e.conditions.length}` : ''}
                                </text>
                            </g>
                        );
                    })}
                    {layout.nodes.map((n) => (
                        <SourceNode
                            key={n.source.alias}
                            node={n}
                            selected={sel.kind === 'source' && sel.alias === n.source.alias}
                            dim={dimming && !hotAliases.has(n.source.alias)}
                            hotColumns={hotColumns}
                            onSelect={() => setSel({kind: 'source', alias: n.source.alias})}
                            onDrill={n.source.inner ? () => props.onDrill(n.source.alias, n.source.inner as ViewModel) : undefined}
                            onToggleColumns={props.onToggleColumns && n.source.kind === 'table' ? () => props.onToggleColumns?.(n.source) : undefined}
                            loading={props.pending.has(n.source.alias)}
                            t={t}
                        />
                    ))}
                    <g onMouseDown={(ev) => ev.stopPropagation()}>
                        <rect x={out.x} y={out.y} width={out.width} height={out.height} rx={8} fill={C.panel} stroke={C.text} strokeOpacity={0.5} />
                        <rect x={out.x} y={out.y} width={out.width} height={HEADER} rx={8} fill={C.text} fillOpacity={0.08} />
                        <text x={out.x + 12} y={out.y + 17} fontSize={13} fontWeight={700} fill={C.text}>
                            {t('node.output')}
                        </text>
                        <text x={out.x + 12} y={out.y + 32} fontSize={10.5} fill={C.muted}>
                            {[
                                t('node.columns', {count: model.outputs.length}),
                                model.distinct ? 'DISTINCT' : '',
                                model.groupBy.length ? 'GROUP BY' : '',
                                model.limit ? `LIMIT ${model.limit}` : '',
                            ]
                                .filter(Boolean)
                                .join(' · ')}
                        </text>
                        {model.outputs.map((o, i) => {
                            const y = out.rows[i].y;
                            const hot = hotOutputs.has(i);
                            return (
                                <g
                                    key={i}
                                    style={{cursor: 'pointer'}}
                                    onMouseEnter={() => props.setHoverOut(i)}
                                    onMouseLeave={() => props.setHoverOut(null)}
                                    onClick={() => setSel({kind: 'output', index: i})}
                                    tabIndex={0}
                                    role="button"
                                    aria-label={`${t('node.output')}: ${o.name} = ${o.expression}`}
                                    onFocus={() => props.setHoverOut(i)}
                                    onBlur={() => props.setHoverOut(null)}
                                    onKeyDown={(ev) => activate(ev, () => setSel({kind: 'output', index: i}))}
                                >
                                    <title>{o.expression}</title>
                                    <rect x={out.x + 1} y={y - ROW / 2} width={out.width - 2} height={ROW} fill={hot ? '#f59e0b' : 'transparent'} fillOpacity={0.18} />
                                    <text x={out.x + 12} y={y + 4} fontSize={11.5} fill={C.text} fontWeight={hot ? 700 : 400} fontFamily={C.mono}>
                                        {clip(o.name, 26)}
                                    </text>
                                    <text x={out.x + out.width - 10} y={y + 4} fontSize={10} fill={C.muted} textAnchor="end">
                                        {o.window ? 'w' : o.direct ? '' : 'ƒ'}
                                    </text>
                                </g>
                            );
                        })}
                    </g>
                </g>
            </svg>
            </div>
        </div>
            <div style={{position: 'absolute', right: 22, bottom: 22, display: 'flex', gap: 4}}>
                <button type="button" style={smallButton} onMouseDown={(e) => e.stopPropagation()} onClick={() => zoomTo(k * 1.25)} aria-label={t('a11y.zoomIn')} title={`${t('a11y.zoomIn')} (+)`}>
                    +
                </button>
                <button type="button" style={smallButton} onMouseDown={(e) => e.stopPropagation()} onClick={() => zoomTo(k * 0.8)} aria-label={t('a11y.zoomOut')} title={`${t('a11y.zoomOut')} (−)`}>
                    −
                </button>
                <span style={{...smallButton, cursor: 'default', minWidth: 44, textAlign: 'center'}}>{Math.round(k * 100)}%</span>
                <button type="button" style={smallButton} onMouseDown={(e) => e.stopPropagation()} onClick={() => fit()} title={`${t('actions.fit')} (0)`}>
                    {t('actions.fit')}
                </button>
            </div>
            <Legend />
        </div>
    );
}

function SourceNode(props: {node: NodeBox; selected: boolean; dim: boolean; hotColumns: Set<string>; onSelect: () => void; onDrill?: () => void; onToggleColumns?: () => void; loading?: boolean; t: T}) {
    const {node, t} = props;
    const s = node.source;
    const kindColor = KIND_COLORS[s.kind];
    const joinCol = s.joinType.endsWith(' subquery') ? SUBQUERY_COLOR : joinColor(s.joinType);
    const title = s.kind === 'subquery' ? t('node.subquery') : s.schema ? `${s.schema}.${s.name}` : s.name;
    return (
        <g
            opacity={props.dim ? 0.3 : 1}
            style={{cursor: 'pointer'}}
            onMouseDown={(ev) => ev.stopPropagation()}
            onClick={props.onSelect}
            tabIndex={0}
            role="button"
            aria-label={`${s.alias}: ${s.joinType} ${s.name || t('node.subquery')}`}
            onKeyDown={(ev) => activate(ev, props.onSelect)}
            onDoubleClick={props.onDrill}
        >
            <title>{`${s.joinType} ${title}${s.alias !== s.name ? ` AS ${s.alias}` : ''}${props.onDrill ? `\n${t('node.drillHint')}` : ''}`}</title>
            <rect x={node.x} y={node.y} width={node.width} height={node.height} rx={8} fill={C.panel} stroke={props.selected ? C.accent : C.border} strokeWidth={props.selected ? 2.5 : 1} />
            <rect x={node.x} y={node.y} width={5} height={node.height} rx={2} fill={kindColor} />
            <text x={node.x + 14} y={node.y + 17} fontSize={13} fontWeight={700} fill={C.text}>
                {clip(s.alias, 20)}
            </text>
            <text x={node.x + node.width - 10} y={node.y + 17} fontSize={9.5} fontWeight={700} fill={joinCol} textAnchor="end">
                {sourceTag(s)}
            </text>
            <text x={node.x + 14} y={node.y + 32} fontSize={10.5} fill={C.muted}>
                {clip(title, props.onToggleColumns ? 28 : 36)}
                {s.kind === 'cte' ? ' · CTE' : ''}
                {s.kind === 'cte' && s.inner && readsItself(s.inner) ? ` · ↻ ${t('node.recursiveCte')}` : ''}
                {s.recursive ? ` · ↻ ${t('node.recursive')}` : ''}
            </text>
            {props.onToggleColumns && (
                <g
                    style={{cursor: 'pointer'}}
                    onClick={(ev) => {
                        ev.stopPropagation();
                        props.onToggleColumns?.();
                    }}
                    role="button"
                    tabIndex={0}
                    aria-label={node.expanded ? t('node.usedColumns') : t('node.allColumns')}
                    onKeyDown={(ev) => activate(ev, () => props.onToggleColumns?.())}
                >
                    <title>{node.expanded ? t('node.usedColumnsHint') : t('node.allColumnsHint')}</title>
                    <rect x={node.x + node.width - 58} y={node.y + 23} width={50} height={14} rx={7} fill={node.expanded ? C.accent : C.panel} stroke={C.accent} />
                    <text x={node.x + node.width - 33} y={node.y + 33} fontSize={9} textAnchor="middle" fill={node.expanded ? '#fff' : C.accent} fontWeight={600}>
                        {props.loading ? '…' : node.expanded ? t('node.usedColumns') : t('node.allColumns')}
                    </text>
                </g>
            )}
            <line x1={node.x + 5} x2={node.x + node.width} y1={node.y + HEADER} y2={node.y + HEADER} stroke={C.border} />
            {node.rows.map((r) => {
                const hot = props.hotColumns.has(`${s.alias}.${r.column}`);
                return (
                    <g key={r.column}>
                        {hot && <rect x={node.x + 5} y={r.y - ROW / 2} width={node.width - 5} height={ROW} fill="#f59e0b" fillOpacity={0.2} />}
                        {node.expanded && r.used && <circle cx={node.x + 10} cy={r.y} r={2.2} fill={C.accent} />}
                        <text x={node.x + 14} y={r.y + 4} fontSize={11} fill={r.used ? C.text : C.muted} fillOpacity={r.used ? 1 : 0.75} fontFamily={C.mono} fontWeight={hot ? 700 : 400}>
                            {clip(r.column, 32)}
                        </text>
                    </g>
                );
            })}
            {node.hiddenColumns > 0 && (
                <text x={node.x + 14} y={node.y + HEADER + PAD + node.rows.length * ROW + ROW / 2 + 4} fontSize={10.5} fill={C.muted}>
                    {t('node.more', {count: node.hiddenColumns})}
                </text>
            )}
            {s.filters.map((f, i) => (
                <g key={`f${i}`}>
                    <title>{`${f.origin}: ${f.text}`}</title>
                    <text x={node.x + 14} y={node.filterTop + i * ROW + ROW / 2 + 4} fontSize={10.5} fill="#b45309" fontFamily={C.mono}>
                        {`⏷ ${clip(f.text, 34)}`}
                    </text>
                </g>
            ))}
            {props.onDrill && (
                <g
                    onClick={(ev) => {
                        ev.stopPropagation();
                        props.onDrill?.();
                    }}
                >
                    <rect x={node.x + node.width - 62} y={node.y + node.height - 22} width={54} height={16} rx={8} fill={kindColor} />
                    <text x={node.x + node.width - 35} y={node.y + node.height - 10.5} fontSize={9.5} fill="#fff" textAnchor="middle" fontWeight={600}>
                        {t('node.open')}
                    </text>
                </g>
            )}
        </g>
    );
}

function Details({model, sel, t, onDrill}: {model: QueryModel; sel: Selection; t: T; onDrill: (label: string, model: ViewModel) => void}) {
    let body: ReactNode;
    if (sel.kind === 'source') {
        const s = model.sources.find((x) => x.alias === sel.alias);
        if (s) {
            const feeds = model.outputs.filter((o) => o.sources.some((r) => r.alias === s.alias));
            body = (
                <>
                    <H>{s.alias}</H>
                    <P muted>{s.kind === 'subquery' ? t('node.subquery') : `${s.schema ? `${s.schema}.` : ''}${s.name}`}</P>
                    <Section title={t('details.join')}>
                        <Code>{s.joinType}</Code>
                        {s.joinConditions.map((c, i) => (
                            <Code key={i}>{`${i === 0 ? 'ON' : 'AND'} ${c}`}</Code>
                        ))}
                    </Section>
                    {s.filters.length > 0 && (
                        <Section title={t('details.filters')}>
                            {s.filters.map((f, i) => (
                                <Code key={i}>{`${f.origin}: ${f.text}`}</Code>
                            ))}
                        </Section>
                    )}
                    <Section title={t('details.columnsUsed', {count: s.columns.length})}>
                        <Code>{s.columns.join(', ') || '—'}</Code>
                    </Section>
                    <Section title={t('details.feeds', {count: feeds.length})}>
                        <Code>{feeds.map((o) => o.name).join(', ') || '—'}</Code>
                    </Section>
                    {s.inner && (
                        <button type="button" style={smallButton} onClick={() => onDrill(s.alias, s.inner as ViewModel)}>
                            {t('node.openInner')}
                        </button>
                    )}
                </>
            );
        }
    } else if (sel.kind === 'edge') {
        const e: JoinEdge | undefined = model.edges[sel.index];
        if (e)
            body = (
                <>
                    <H>{`${e.from} → ${e.to}`}</H>
                    <Section title={e.origin === 'WHERE' ? t('details.whereJoin') : e.joinType}>
                        {e.conditions.map((c, i) => (
                            <Code key={i}>{`${i === 0 ? (e.origin === 'WHERE' ? 'WHERE' : 'ON') : 'AND'} ${c}`}</Code>
                        ))}
                    </Section>
                </>
            );
    } else if (sel.kind === 'output') {
        const o = model.outputs[sel.index];
        if (o)
            body = (
                <>
                    <H>{o.name}</H>
                    <Section title={t('details.expression')}>
                        <Code>{o.expression}</Code>
                    </Section>
                    {o.window && (
                        <Section title={t('details.window')}>
                            <Code>{`OVER ${o.window}`}</Code>
                        </Section>
                    )}
                    <Section title={t('details.from')}>
                        <Code>{o.sources.map((r) => `${r.alias ?? '?'}.${r.column}`).join('\n') || t('details.constant')}</Code>
                    </Section>
                </>
            );
    }
    if (!body) {
        body = (
            <>
                <H>{t('details.overview')}</H>
                <P muted>{t('details.hint')}</P>
                <Section title={t('details.sources', {count: model.sources.length})}>
                    <Code>{model.sources.map((s) => `${sourceTag(s).padEnd(6)} ${s.alias}`).join('\n')}</Code>
                </Section>
                {model.where.length > 0 && (
                    <Section title="WHERE">
                        {model.where.map((w, i) => (
                            <Code key={i}>{w}</Code>
                        ))}
                    </Section>
                )}
                {model.groupBy.length > 0 && (
                    <Section title="GROUP BY">
                        <Code>{model.groupBy.join(', ')}</Code>
                    </Section>
                )}
                {model.having.length > 0 && (
                    <Section title="HAVING">
                        {model.having.map((w, i) => (
                            <Code key={i}>{w}</Code>
                        ))}
                    </Section>
                )}
                {model.windows.length > 0 && (
                    <Section title="WINDOW">
                        {model.windows.map((w) => (
                            <Code key={w.name}>{`${w.name} AS ${w.definition}`}</Code>
                        ))}
                    </Section>
                )}
                {model.orderBy.length > 0 && (
                    <Section title="ORDER BY">
                        <Code>{model.orderBy.join(', ')}</Code>
                    </Section>
                )}
                {model.limit && (
                    <Section title="LIMIT">
                        <Code>{model.limit}</Code>
                    </Section>
                )}
                {model.ctes.length > 0 && (
                    <Section title="WITH">
                        {model.ctes.map((c) => (
                            <button key={c.name} type="button" style={{...smallButton, marginRight: 4, marginBottom: 4}} onClick={() => onDrill(c.name, c.model)}>
                                {c.name}
                            </button>
                        ))}
                    </Section>
                )}
            </>
        );
    }
    return (
        <div style={{width: 290, flexShrink: 0, overflow: 'auto', border: `1px solid ${C.border}`, borderRadius: 6, padding: 10, fontSize: 12, background: C.panel}}>
            {body}
        </div>
    );
}

function Legend() {
    const items: [string, string][] = [
        ['INNER', joinColor('INNER JOIN')],
        ['LEFT', joinColor('LEFT JOIN')],
        ['RIGHT', joinColor('RIGHT JOIN')],
        ['FULL', joinColor('FULL JOIN')],
    ];
    return (
        <div style={{position: 'absolute', left: 8, bottom: 22, display: 'flex', gap: 10, fontSize: 10.5, color: C.muted, background: C.panel, padding: '3px 8px', borderRadius: 6, border: `1px solid ${C.border}`}}>
            {items.map(([label, color]) => (
                <span key={label} style={{display: 'flex', alignItems: 'center', gap: 4}}>
                    <span style={{width: 14, height: 2, background: color, display: 'inline-block'}} />
                    {label}
                </span>
            ))}
            <span style={{color: '#b45309'}}>⏷ filter</span>
            <span>ƒ expression</span>
            <span>w window</span>
            <span>┄ WHERE / subquery</span>
        </div>
    );
}

function Tabs<V extends string>({value, onChange, items}: {value: V; onChange: (v: V) => void; items: [V, string][]}) {
    return (
        <span style={{display: 'inline-flex', border: `1px solid ${C.border}`, borderRadius: 6, overflow: 'hidden'}}>
            {items.map(([v, label]) => (
                <button
                    key={v}
                    type="button"
                    onClick={() => onChange(v)}
                    style={{padding: '3px 10px', fontSize: 12, border: 0, cursor: 'pointer', background: v === value ? C.accent : 'transparent', color: v === value ? '#fff' : C.text}}
                >
                    {label}
                </button>
            ))}
        </span>
    );
}

const H = ({children}: {children: ReactNode}) => <div style={{fontWeight: 700, fontSize: 14, marginBottom: 2, wordBreak: 'break-all'}}>{children}</div>;
const P = ({children, muted}: {children: ReactNode; muted?: boolean}) => <div style={{color: muted ? C.muted : C.text, marginBottom: 8, wordBreak: 'break-all'}}>{children}</div>;
const Section = ({title, children}: {title: string; children: ReactNode}) => (
    <div style={{marginBottom: 10}}>
        <div style={{fontSize: 10.5, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 3}}>{title}</div>
        {children}
    </div>
);
const Code = ({children}: {children: ReactNode}) => (
    <div style={{fontFamily: C.mono, fontSize: 11.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', marginBottom: 2}}>{children}</div>
);

const smallButton: CSSProperties = {
    padding: '3px 10px',
    fontSize: 12,
    border: `1px solid ${C.border}`,
    borderRadius: 6,
    background: C.panel,
    color: C.text,
    cursor: 'pointer',
};

function linkButton(current: boolean): CSSProperties {
    return {border: 0, background: 'transparent', padding: 0, fontSize: 12, cursor: current ? 'default' : 'pointer', color: current ? C.text : C.accent, fontWeight: current ? 700 : 400};
}

function clip(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function polyline(points: {x: number; y: number}[]): string {
    if (points.length < 3) return points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
    let d = `M${points[0].x},${points[0].y}`;
    for (let i = 1; i < points.length - 1; i++) {
        const p = points[i];
        const n = points[i + 1];
        const mx = (p.x + n.x) / 2;
        const my = (p.y + n.y) / 2;
        d += ` Q${p.x},${p.y} ${i === points.length - 2 ? `${n.x},${n.y}` : `${mx},${my}`}`;
    }
    return d;
}

function curve(x1: number, y1: number, x2: number, y2: number): string {
    const dx = Math.max(40, (x2 - x1) / 2);
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}


function createViewSql(name: string, body: string, dialect: Dialect): string {
    const q = dialect === 'postgresql' ? `"${name.replace(/"/g, '""')}"` : `\`${name.replace(/`/g, '``')}\``;
    return `CREATE OR REPLACE VIEW ${q} AS\n${body.trim().replace(/;\s*$/, '')};\n`;
}

/** The diagram as a standalone SVG at 100%, with theme colours written out. */
function exportSvg(): string | null {
    const live = document.querySelector('svg[data-vd-canvas]') as SVGSVGElement | null;
    if (!live) return null;
    const w = Number(live.dataset.w);
    const h = Number(live.dataset.h);
    const svg = live.cloneNode(true) as SVGSVGElement;
    svg.removeAttribute('style');
    for (const a of ['data-vd-canvas', 'data-w', 'data-h']) svg.removeAttribute(a);
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('font-family', 'Segoe UI, Arial, sans-serif');
    svg.querySelector('g')?.setAttribute('transform', '');
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', C.bg);
    svg.insertBefore(bg, svg.firstChild);
    const root = getComputedStyle(document.documentElement);
    const text = new XMLSerializer().serializeToString(svg);
    const resolved = text.replace(/var\((--[\w-]+)(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, v: string, fallback?: string) => root.getPropertyValue(v).trim() || (fallback ?? '').trim() || '#000');
    return `<?xml version="1.0" encoding="UTF-8"?>\n${resolved}`;
}

function readsItself(model: ViewModel): boolean {
    const parts = model.kind === 'set' ? model.parts : [model];
    return parts.some((p) => p.sources.some((s) => s.recursive));
}

function activate(ev: {key: string; preventDefault: () => void; stopPropagation: () => void}, fn: () => void) {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault();
    ev.stopPropagation();
    fn();
}

/** Renders the exported SVG into a PNG at twice its size (capped for very large diagrams). */
function svgToPng(svg: string): Promise<Blob> {
    return new Promise((resolve, reject) => {
        const w = Number(/width="([\d.]+)"/.exec(svg)?.[1] ?? 1000);
        const h = Number(/height="([\d.]+)"/.exec(svg)?.[1] ?? 800);
        const scale = Math.max(0.25, Math.min(2, 16000 / Math.max(w, h)));
        const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}));
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(w * scale);
            canvas.height = Math.round(h * scale);
            const ctx = canvas.getContext('2d');
            if (!ctx) return reject(new Error('No canvas'));
            ctx.scale(scale, scale);
            ctx.drawImage(img, 0, 0, w, h);
            URL.revokeObjectURL(url);
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('PNG export failed'));
        };
        img.src = url;
    });
}
