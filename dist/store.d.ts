import { type Schedule } from "./scheduler.ts";
export type SymbolRef = string | number;
export type Listener = (id: number) => void;
export type BatchListener = (ids: Int32Array, count: number) => void;
export interface TickStoreOptions<F extends string> {
    /** Numeric fields per symbol, e.g. ["bid", "ask", "last", "volume"]. */
    fields: readonly F[];
    /** Initial symbol capacity (grows automatically). */
    capacity?: number;
    /** When to deliver notifications. Default: once per animation frame. */
    schedule?: Schedule;
}
/**
 * Columnar, allocation-free store for live market data.
 *
 * - Values live in one Float64Array (row = symbol, column = field).
 * - Any number of writes to a symbol between frames => ONE notification.
 * - Symbols are interned to integer ids; hot paths can use ids directly.
 */
export declare class TickStore<F extends string = string> {
    readonly fields: readonly F[];
    readonly stride: number;
    /** Raw values, `data[id * stride + fieldIndex]`. Reallocated on growth: don't cache it. */
    data: Float64Array;
    /** Direction of the last change per cell: 1 up, -1 down, 0 none. */
    dir: Int8Array;
    /** Total writes that changed a value. */
    ticks: number;
    /** Total flushes delivered. */
    flushes: number;
    private readonly fieldIdx;
    private readonly ids;
    private names;
    private cap;
    private versions;
    private dirty;
    private dirtyA;
    private dirtyB;
    private dirtyCount;
    private subs;
    private batchSubs;
    private scheduled;
    private schedule;
    /** Bumped by setSchedule so a pending delivery from the old schedule is ignored. */
    private gen;
    constructor(opts: TickStoreOptions<F>);
    /** Intern a symbol and return its integer id (creates it if missing). */
    id(symbol: SymbolRef): number;
    has(symbol: string): boolean;
    symbol(id: number): string;
    symbols(): readonly string[];
    get size(): number;
    /** Column index of a field name. */
    field(name: F | number): number;
    /** Write one value. No-op (and no notification) if unchanged. */
    set(symbol: SymbolRef, field: F | number, value: number): void;
    /** Write several fields of one symbol. */
    update(symbol: SymbolRef, values: Partial<Record<F, number>>): void;
    /**
     * Fastest path: write a full row from a packed numeric buffer.
     * NaN entries mean "unchanged". Used by worker feeds.
     */
    setPacked(id: number, src: ArrayLike<number>, offset?: number): void;
    get(symbol: SymbolRef, field: F | number): number;
    /** 1 if the last change went up, -1 if down, 0 otherwise. */
    direction(symbol: SymbolRef, field: F | number): number;
    /** Monotonic counter bumped once per delivered change of the symbol. */
    version(symbol: SymbolRef): number;
    /** Allocate a plain object for one symbol (use for non-hot paths). */
    row(symbol: SymbolRef): Record<F, number>;
    /** Called at most once per flush when the symbol changed. */
    subscribe(symbol: SymbolRef, listener: Listener): () => void;
    /** Called once per flush with every symbol id that changed. Ideal for grids/canvas. */
    subscribeBatch(listener: BatchListener): () => void;
    /**
     * Change how often subscribers are notified, at runtime (e.g. a user-chosen
     * "update every 500 ms"). Writes are never delayed or dropped; only delivery is paced.
     * A delivery pending under the old schedule is moved to the new one.
     */
    setSchedule(schedule: Schedule): void;
    private request;
    /** Deliver pending notifications now. Called automatically by the schedule. */
    flush(): void;
    private mark;
    private grow;
}
export declare function createTickStore<F extends string>(opts: TickStoreOptions<F>): TickStore<F>;
