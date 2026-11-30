/**
 * Fast sorting for live data.
 *
 * - `sortIds` sorts symbol ids by a field using a typed key array (no object allocation).
 * - `SortedView` keeps an order up to date while ticks stream in, re-sorting at most
 *   every `interval` ms and only notifying when the order actually changed.
 * - `reorderChildren` (in "hypertick/dom") applies a new order with the minimum DOM moves.
 */
import type { TickStore } from "./store.ts";
/** Sort key: a field name, a field index, or a function id -> number (e.g. alphabetical rank). */
export type SortBy<F extends string> = F | number | ((id: number) => number);
export type SortDir = 1 | -1;
/**
 * Return `ids` sorted by `by`. NaN values always go last.
 * Sorts in place into `out` (defaults to a copy of `ids`).
 */
export declare function sortIds<F extends string>(store: TickStore<F>, by: SortBy<F>, dir?: SortDir, ids?: ArrayLike<number>, out?: Int32Array): Int32Array;
export interface SortedViewOptions<F extends string> {
    by: SortBy<F>;
    dir?: SortDir;
    /** Restrict to these ids (default: every symbol in the store). */
    ids?: ArrayLike<number>;
    /** Re-sort at most every N ms while data changes. 0 = never auto re-sort. Default 1000. */
    interval?: number;
    /** Called with the new order whenever it changes. */
    onChange?: (order: Int32Array) => void;
}
/** A live sorted list of ids over a TickStore. */
export declare class SortedView<F extends string = string> {
    order: Int32Array;
    by: SortBy<F>;
    dir: SortDir;
    private readonly store;
    private readonly ids?;
    onChange?: (order: Int32Array) => void;
    private interval;
    private dirty;
    private timer;
    private readonly off;
    constructor(store: TickStore<F>, opts: SortedViewOptions<F>);
    /** Change the sort key/direction and re-sort immediately. */
    sort(by: SortBy<F>, dir?: SortDir): Int32Array;
    /** Change how often live re-sorting runs (0 disables). */
    setInterval(ms: number): void;
    /** Re-sort now. Notifies only if the order changed (or `force`). */
    refresh(force?: boolean): Int32Array;
    destroy(): void;
}
