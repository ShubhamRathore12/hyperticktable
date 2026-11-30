/**
 * Svelte adapter. Returns objects implementing the Svelte store contract
 * (also usable by Solid's `from`, Angular via a tiny wrapper, or any lib).
 * No Svelte import needed.
 *
 *   const price = tick(store, "AAPL", "last");   // in .svelte: {$price}
 */
import type { SymbolRef, TickStore } from "./store.ts";
import type { OrderBook, Level } from "./orderbook.ts";
export interface Readable<T> {
    subscribe(run: (value: T) => void): () => void;
}
export declare function tick<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): Readable<number>;
export declare function quote<F extends string>(store: TickStore<F>, symbol: SymbolRef): Readable<Record<F, number>>;
export declare function book(b: OrderBook, depth?: number): Readable<{
    bids: Level[];
    asks: Level[];
}>;
