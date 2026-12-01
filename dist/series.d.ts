import { type Schedule } from "./scheduler.ts";
/** Fixed-capacity columnar ring buffer of numbers. Oldest rows are overwritten. */
export declare class RingBuffer {
    readonly capacity: number;
    readonly columns: number;
    readonly data: Float64Array;
    private head;
    private count;
    constructor(capacity: number, columns?: number);
    get length(): number;
    /** Append a row; returns its slot. */
    push(...values: number[]): number;
    /** Physical slot of logical index i (0 = oldest, -1 = newest). */
    slot(i: number): number;
    get(i: number, col?: number): number;
    setAt(i: number, col: number, v: number): void;
    /** Copy one column, oldest first, into `out`. */
    column(col: number, out?: Float64Array): Float64Array;
    clear(): void;
}
export declare const T = 0, O = 1, H = 2, L = 3, C = 4, V = 5;
export interface Candle {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}
export interface CandleSeriesOptions {
    /** Bucket size in ms (e.g. 60_000 for 1m). */
    interval: number;
    /** Max candles kept. Default 2000. */
    capacity?: number;
    schedule?: Schedule;
}
/** Aggregates trades into OHLCV candles with frame-coalesced notifications. */
export declare class CandleSeries {
    readonly interval: number;
    readonly buf: RingBuffer;
    version: number;
    private readonly notifier;
    constructor(opts: CandleSeriesOptions);
    get length(): number;
    addTrade(time: number, price: number, size?: number): void;
    /** Read candle i (0 oldest, -1 newest). */
    at(i: number, out?: Partial<Candle>): Candle;
    toArray(): Candle[];
    subscribe(fn: () => void): () => void;
    /** Change how often subscribers are notified (e.g. every(500)). */
    setSchedule(schedule: Schedule): void;
    flush(): void;
}
