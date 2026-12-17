// ViewSQLDiagram4Tabularis, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net).
// Licensed under the Apache License, Version 2.0. SPDX-License-Identifier: Apache-2.0

// Column-name suggestions for the Edit tab's text fields. Typing "alias."
// lists that table's columns; typing a word lists the matching aliases and
// columns. Arrow keys move, Enter or Tab accepts, Escape closes.

import {useRef, useState} from 'react';
import type {CSSProperties, KeyboardEvent} from 'react';

export interface Hints {
    /** Table aliases in FROM order. */
    aliases: string[];
    /** Columns by alias (lower case key). */
    columns: Map<string, string[]>;
}

export interface Suggestion {
    /** What replaces the word being typed. */
    insert: string;
    label: string;
    detail?: string;
}

const MAX = 12;
const IDENT = /[A-Za-z_À-￿][\w$À-￿]*/;
const needsQuote = (name: string) => !new RegExp(`^${IDENT.source}$`).test(name);

/** The word before the caret and what to offer for it. */
export function suggestionsFor(text: string, caret: number, hints: Hints, quote: (n: string) => string): {start: number; items: Suggestion[]} {
    const before = text.slice(0, caret);
    const q = (n: string) => (needsQuote(n) ? quote(n) : n);
    const dotted = /([A-Za-z_À-￿][\w$À-￿]*|`[^`]+`|"[^"]+")\.([\w$À-￿]*)$/.exec(before);
    if (dotted) {
        const alias = dotted[1].replace(/^[`"]|[`"]$/g, '');
        const typed = dotted[2].toLowerCase();
        const cols = hints.columns.get(alias.toLowerCase()) ?? [];
        const items = cols
            .filter((c) => c.toLowerCase().startsWith(typed) && c.toLowerCase() !== typed)
            .slice(0, MAX)
            .map((c) => ({insert: q(c), label: c, detail: alias}));
        return {start: caret - dotted[2].length, items};
    }
    const word = /([A-Za-z_À-￿][\w$À-￿]*)$/.exec(before);
    if (!word) return {start: caret, items: []};
    // Not right after a quote or a digit-led token (e.g. inside 'text' or 12abc).
    const start = caret - word[1].length;
    if (start > 0 && /['"`\w]/.test(before[start - 1])) return {start, items: []};
    const typed = word[1].toLowerCase();
    const items: Suggestion[] = [];
    for (const a of hints.aliases) {
        if (a.toLowerCase().startsWith(typed) && a.toLowerCase() !== typed) items.push({insert: `${q(a)}.`, label: `${a}.`, detail: 'table'});
    }
    for (const a of hints.aliases) {
        for (const c of hints.columns.get(a.toLowerCase()) ?? []) {
            if (items.length >= MAX) break;
            if (c.toLowerCase().startsWith(typed)) items.push({insert: `${q(a)}.${q(c)}`, label: `${a}.${c}`});
        }
    }
    return {start, items: items.slice(0, MAX)};
}

type El = HTMLInputElement | HTMLTextAreaElement;

/**
 * A text input or textarea with the suggestion list under it. `onKeyDown` is
 * called only for keys the list does not take.
 */
export function SuggestField(props: {
    value: string;
    onChange: (text: string) => void;
    onBlur?: () => void;
    onKeyDown?: (e: KeyboardEvent<El>) => void;
    hints?: Hints;
    quote: (n: string) => string;
    multiline?: boolean;
    rows?: number;
    placeholder?: string;
    style: CSSProperties;
    wrapStyle?: CSSProperties;
    ariaLabel?: string;
}) {
    const [list, setList] = useState<{start: number; items: Suggestion[]} | null>(null);
    const [active, setActive] = useState(0);

    const refresh = (el: El) => {
        if (!props.hints) return;
        const caret = el.selectionStart ?? el.value.length;
        const found = suggestionsFor(el.value, caret, props.hints, props.quote);
        setList(found.items.length ? found : null);
        setActive(0);
    };
    const accept = (el: El, s: Suggestion) => {
        if (!list) return;
        const caret = el.selectionStart ?? el.value.length;
        const next = el.value.slice(0, list.start) + s.insert + el.value.slice(caret);
        const pos = list.start + s.insert.length;
        props.onChange(next);
        setList(null);
        requestAnimationFrame(() => {
            el.setSelectionRange(pos, pos);
            el.focus();
            if (s.insert.endsWith('.')) refresh(el);
        });
    };
    const keyDown = (e: KeyboardEvent<El>) => {
        if (list) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const n = list.items.length;
                setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
                return;
            }
            if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
                e.preventDefault();
                accept(e.currentTarget, list.items[active]);
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setList(null);
                return;
            }
        }
        props.onKeyDown?.(e);
    };
    const common = {
        value: props.value,
        placeholder: props.placeholder,
        'aria-label': props.ariaLabel,
        'aria-autocomplete': 'list' as const,
        spellCheck: false,
        onChange: (e: {currentTarget: El}) => {
            props.onChange(e.currentTarget.value);
            refresh(e.currentTarget);
        },
        onKeyDown: keyDown,
        onBlur: () => {
            setList(null);
            props.onBlur?.();
        },
        onClick: (e: {currentTarget: El}) => (list ? refresh(e.currentTarget) : undefined),
    };
    const fieldRef = useRef<El | null>(null);
    return (
        <div style={{position: 'relative', ...props.wrapStyle}}>
            {props.multiline ? (
                <textarea {...common} ref={(el) => void (fieldRef.current = el)} rows={props.rows} style={props.style} />
            ) : (
                <input {...common} ref={(el) => void (fieldRef.current = el)} style={props.style} />
            )}
            {list && (
                <div role="listbox" style={popup}>
                    {list.items.map((s, i) => (
                        <div
                            key={s.label}
                            role="option"
                            aria-selected={i === active}
                            onMouseDown={(e) => {
                                e.preventDefault();
                                if (fieldRef.current) accept(fieldRef.current, s);
                            }}
                            onMouseEnter={() => setActive(i)}
                            style={{...option, background: i === active ? 'var(--accent-primary, #2563eb)' : 'transparent', color: i === active ? '#fff' : 'inherit'}}
                        >
                            <span>{s.label}</span>
                            {s.detail && <span style={{opacity: 0.65, fontSize: 10.5}}>{s.detail}</span>}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

const popup: CSSProperties = {
    position: 'absolute',
    left: 0,
    top: '100%',
    zIndex: 5,
    minWidth: 200,
    maxWidth: 420,
    maxHeight: 220,
    overflowY: 'auto',
    marginTop: 2,
    padding: 2,
    border: '1px solid var(--border-default, #d0d7de)',
    borderRadius: 6,
    background: 'var(--bg-elevated, #ffffff)',
    color: 'var(--text-primary, #1f2328)',
    boxShadow: '0 6px 18px rgba(0,0,0,0.18)',
    fontFamily: 'var(--font-mono, ui-monospace, Consolas, monospace)',
    fontSize: 12,
};
const option: CSSProperties = {display: 'flex', justifyContent: 'space-between', gap: 12, padding: '3px 8px', borderRadius: 4, cursor: 'pointer', whiteSpace: 'nowrap'};
