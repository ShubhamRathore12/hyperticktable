/** Vue 3 adapter (composables). Refs update at most once per frame. */
import { type ShallowRef } from "vue";
import type { SymbolRef, TickStore } from "./store.ts";
import type { OrderBook, Level } from "./orderbook.ts";
export declare function useTick<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): Readonly<ShallowRef<number>>;
export declare function useQuote<F extends string>(store: TickStore<F>, symbol: SymbolRef): Readonly<ShallowRef<Record<F, number>>>;
export declare function useBook(book: OrderBook, depth?: number): Readonly<ShallowRef<{
    bids: Level[];
    asks: Level[];
}>>;
