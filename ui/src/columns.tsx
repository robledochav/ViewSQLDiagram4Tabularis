// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// The full column lists of the tables a view reads, fetched on demand
// (one read-only query per batch) and shared by the Diagram and Edit tabs.

import {createContext, useCallback, useContext, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import type {ColumnInfo, TableRef} from './fetchViewSql';
import {tableKey} from './fetchViewSql';

export type LoadColumns = (tables: TableRef[]) => Promise<Map<string, ColumnInfo[]>>;

interface Store {
    available: boolean;
    get: (t: TableRef) => ColumnInfo[] | undefined;
    ensure: (tables: TableRef[]) => void;
    failed: string | null;
}

const Ctx = createContext<Store>({available: false, get: () => undefined, ensure: () => {}, failed: null});

export function ColumnsProvider({load, children}: {load?: LoadColumns; children: ReactNode}) {
    const [cache, setCache] = useState<Map<string, ColumnInfo[]>>(new Map());
    const [failed, setFailed] = useState<string | null>(null);
    const asked = useRef(new Set<string>());
    const ensure = useCallback(
        (tables: TableRef[]) => {
            if (!load) return;
            const missing = tables.filter((t) => !asked.current.has(tableKey(t)));
            if (!missing.length) return;
            missing.forEach((t) => asked.current.add(tableKey(t)));
            load(missing)
                .then((found) =>
                    setCache((prev) => {
                        const next = new Map(prev);
                        for (const t of missing) next.set(tableKey(t), found.get(tableKey(t)) ?? []);
                        return next;
                    }),
                )
                .catch((e: unknown) => {
                    missing.forEach((t) => asked.current.delete(tableKey(t)));
                    setFailed(e instanceof Error ? e.message : String(e));
                });
        },
        [load],
    );
    const get = useCallback((t: TableRef) => cache.get(tableKey(t)), [cache]);
    return <Ctx.Provider value={{available: !!load, get, ensure, failed}}>{children}</Ctx.Provider>;
}

export const useColumns = () => useContext(Ctx);
