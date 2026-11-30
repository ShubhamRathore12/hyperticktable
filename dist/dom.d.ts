/**
 * Direct DOM binding: the fastest way to render ticking numbers in ANY framework.
 * The framework renders the cell once; hypertick patches a Text node in place.
 * No virtual DOM, no diffing, no component re-render per tick.
 */
import type { SymbolRef, TickStore } from "./store.ts";
export type Format = (v: number) => string;
export interface BindOptions {
    format?: Format;
    /**
     * Flash on change: sets `data-tick="up" | "down"` on the element, cleared after
     * `flash` ms (default 400). Style it with CSS. `false` disables.
     */
    flash?: boolean | number;
    /** Keep `data-sign="pos" | "neg" | "zero"` in sync with the value's sign (for P&L / % change). */
    sign?: boolean;
}
/** Flash an element up/down for `ms` (shared timer; safe to call at high frequency). */
export declare function flash(el: HTMLElement, dir: number, ms?: number): void;
/** Bind one store cell to an element's text. Returns an unbind function. */
export declare function bindTick<F extends string>(el: HTMLElement, store: TickStore<F>, symbol: SymbolRef, field: F | number, opts?: BindOptions): () => void;
/**
 * Bind every element under `root` that has `data-symbol` and `data-field`
 * attributes. Great for server-rendered (Next.js RSC / static) tables.
 */
export declare function bindAll<F extends string>(root: ParentNode, store: TickStore<F>, formats?: Partial<Record<F, Format>>, opts?: Omit<BindOptions, "format">): () => void;
/** Fixed decimals, e.g. fixed(2)(1234.5) => "1234.50". */
export declare function fixed(decimals: number): Format;
/** Grouped number with cached Intl formatter, e.g. "1,234,567.89". */
export declare function grouped(decimals?: number, locale?: string): Format;
/** Compact volume, e.g. 1.2K / 3.4M / 5.6B. */
export declare const compact: Format;
/** Signed percent, e.g. "+1.23%". */
export declare const percent: Format;
/** Recommended flash CSS; inject once with `injectTickStyles()` or copy it. */
export declare const tickCss = "\n[data-tick=\"up\"]{color:#16a34a;transition:none}\n[data-tick=\"down\"]{color:#dc2626;transition:none}\n[data-symbol]{transition:color .4s ease-out;font-variant-numeric:tabular-nums}\n";
export declare function injectTickStyles(): void;
/**
 * Put `container`'s children in `order` (ids) using `nodes[id]`, moving only the
 * nodes that are out of place. Bound cells keep working; nothing is re-created.
 * Works for <tbody>/<tr> and plain <div> rows alike.
 */
export declare function reorderChildren(container: Node, nodes: ArrayLike<Node>, order: ArrayLike<number>): number;
