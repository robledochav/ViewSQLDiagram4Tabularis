// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// Places the sources of one SELECT with dagre (left to right, following
// the joins) and puts the output columns in a box on the far right.

import dagre from '@dagrejs/dagre';
import type {QueryModel, Source} from './model';

export const NODE_WIDTH = 250;
export const OUTPUT_WIDTH = 270;
export const HEADER = 40;
export const ROW = 18;
export const PAD = 8;
export const MAX_COLUMNS = 14;

export interface NodeBox {
    source: Source;
    x: number;
    y: number;
    width: number;
    height: number;
    /** Columns drawn in the box, and the y of each row's middle; used = the view reads it. */
    rows: {column: string; y: number; used: boolean}[];
    /** Showing every column of the table, not only the used ones. */
    expanded: boolean;
    hiddenColumns: number;
    filterTop: number;
}

export interface EdgePath {
    index: number;
    points: {x: number; y: number}[];
}

export interface Layout {
    nodes: NodeBox[];
    edges: EdgePath[];
    output: {x: number; y: number; width: number; height: number; rows: {y: number}[]};
    width: number;
    height: number;
}

export const MAX_ALL_COLUMNS = 80;

/** The columns a card lists: the used ones, or every column of the table when expanded. */
function shownColumns(source: Source, all?: string[]): {list: {column: string; used: boolean}[]; hidden: number} {
    if (!all) {
        const list = source.columns.slice(0, MAX_COLUMNS).map((column) => ({column, used: true}));
        return {list, hidden: source.columns.length - list.length};
    }
    const used = new Set(source.columns.map((c) => c.toLowerCase()));
    const merged = [...all.map((column) => ({column, used: used.has(column.toLowerCase())}))];
    for (const c of source.columns) if (!all.some((a) => a.toLowerCase() === c.toLowerCase())) merged.push({column: c, used: true});
    const list = merged.slice(0, MAX_ALL_COLUMNS);
    return {list, hidden: merged.length - list.length};
}

function nodeHeight(source: Source, all?: string[]): number {
    const {list, hidden} = shownColumns(source, all);
    const cols = list.length + (hidden > 0 ? 1 : 0);
    return HEADER + PAD + cols * ROW + (source.filters.length ? PAD + source.filters.length * ROW : 0) + PAD;
}

/** expanded: alias -> every column of that source's table, for the cards showing all columns. */
export function layoutQuery(model: QueryModel, expanded: Map<string, string[]> = new Map()): Layout {
    const g = new dagre.graphlib.Graph({multigraph: true});
    g.setGraph({rankdir: 'LR', nodesep: 26, ranksep: 90, marginx: 20, marginy: 20});
    g.setDefaultEdgeLabel(() => ({}));
    for (const s of model.sources) g.setNode(s.alias, {width: NODE_WIDTH, height: nodeHeight(s, expanded.get(s.alias))});
    model.edges.forEach((e, i) => {
        if (g.hasNode(e.from) && g.hasNode(e.to)) g.setEdge(e.from, e.to, {}, String(i));
    });
    dagre.layout(g);

    const nodes: NodeBox[] = model.sources.map((source) => {
        const n = g.node(source.alias);
        const x = n.x - NODE_WIDTH / 2;
        const y = n.y - n.height / 2;
        const all = expanded.get(source.alias);
        const {list, hidden} = shownColumns(source, all);
        const rows = list.map((r, i) => ({...r, y: y + HEADER + PAD + i * ROW + ROW / 2}));
        const extra = hidden > 0 ? 1 : 0;
        return {
            source,
            x,
            y,
            width: NODE_WIDTH,
            height: n.height,
            rows,
            expanded: !!all,
            hiddenColumns: hidden,
            filterTop: y + HEADER + PAD + (list.length + extra) * ROW + PAD,
        };
    });

    const edges: EdgePath[] = [];
    model.edges.forEach((e, i) => {
        const data = g.edge({v: e.from, w: e.to, name: String(i)});
        if (data?.points) edges.push({index: i, points: data.points});
    });

    const maxX = nodes.reduce((m, n) => Math.max(m, n.x + n.width), 0);
    const maxY = nodes.reduce((m, n) => Math.max(m, n.y + n.height), 0);
    const outHeight = HEADER + PAD + model.outputs.length * ROW + PAD;
    const outX = maxX + 160;
    const outY = Math.max(20, (maxY - outHeight) / 2);
    const output = {
        x: outX,
        y: outY,
        width: OUTPUT_WIDTH,
        height: outHeight,
        rows: model.outputs.map((_, i) => ({y: outY + HEADER + PAD + i * ROW + ROW / 2})),
    };
    return {
        nodes,
        edges,
        output,
        width: outX + OUTPUT_WIDTH + 20,
        height: Math.max(maxY, outY + outHeight) + 20,
    };
}
