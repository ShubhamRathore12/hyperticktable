import type { SymbolRef, TickStore } from "./store.ts";
import type { OrderBook, Level } from "./orderbook.ts";
export declare function useTick<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): number;
export declare function useQuote<F extends string>(store: TickStore<F>, symbol: SymbolRef): Record<F, number>;
export declare function useBook(book: OrderBook, depth?: number): {
    bids: Level[];
    asks: Level[];
};
