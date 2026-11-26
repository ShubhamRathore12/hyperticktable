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

export function tick<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): Readable<number> {
  const id = store.id(symbol);
  const f = store.field(field);
  return {
    subscribe(run) {
      run(store.data[id * store.stride + f]!);
      return store.subscribe(id, () => run(store.data[id * store.stride + f]!));
    },
  };
}

export function quote<F extends string>(store: TickStore<F>, symbol: SymbolRef): Readable<Record<F, number>> {
  return {
    subscribe(run) {
      run(store.row(symbol));
      return store.subscribe(symbol, () => run(store.row(symbol)));
    },
  };
}

export function book(b: OrderBook, depth = 20): Readable<{ bids: Level[]; asks: Level[] }> {
  const read = () => ({ bids: b.levels("bid", depth, []), asks: b.levels("ask", depth, []) });
  return {
    subscribe(run) {
      run(read());
      return b.subscribe(() => run(read()));
    },
  };
}
