import { type Schedule } from "./scheduler.ts";
/** One side of a book: sorted parallel typed arrays, binary-searched. */
export declare class BookSide {
    prices: Float64Array;
    sizes: Float64Array;
    length: number;
    readonly descending: boolean;
    constructor(descending: boolean, capacity?: number);
    /** Index of `price`, or -(insertionPoint + 1) if absent. */
    indexOf(price: number): number;
    /** Set the size at a price level; size <= 0 removes the level. */
    set(price: number, size: number): void;
    sizeAt(price: number): number;
    get best(): number;
    clear(): void;
    /** Keep only the best `n` levels. */
    truncate(n: number): void;
    private grow;
}
export type Side = "bid" | "ask" | "buy" | "sell" | 0 | 1;
export interface Level {
    price: number;
    size: number;
    /** Cumulative size from the top of book to this level. */
    total: number;
}
export interface OrderBookOptions {
    schedule?: Schedule;
    /** Cap levels per side (drops the worst). Default: unlimited. */
    maxDepth?: number;
}
/** L2 order book with frame-coalesced notifications. */
export declare class OrderBook {
    readonly bids: BookSide;
    readonly asks: BookSide;
    /** Bumped once per delivered change. */
    version: number;
    private readonly notifier;
    private readonly maxDepth;
    constructor(opts?: OrderBookOptions);
    private side;
    /** Apply one level update (size 0 deletes). */
    apply(side: Side, price: number, size: number): void;
    /** Replace the whole book from [price, size] pairs. */
    snapshot(bids: ArrayLike<readonly [number, number]>, asks: ArrayLike<readonly [number, number]>): void;
    get bestBid(): number;
    get bestAsk(): number;
    get spread(): number;
    get mid(): number;
    /** Top `n` levels of a side with cumulative totals. Reuses `out` to avoid allocation. */
    levels(side: Side, n: number, out?: Level[]): Level[];
    subscribe(fn: () => void): () => void;
    /** Change how often subscribers are notified (e.g. every(500)). */
    setSchedule(schedule: Schedule): void;
    flush(): void;
}
