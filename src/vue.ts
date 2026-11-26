/** Vue 3 adapter (composables). Refs update at most once per frame. */
import { getCurrentScope, onScopeDispose, shallowRef, type ShallowRef } from "vue";
import type { SymbolRef, TickStore } from "./store.ts";
import type { OrderBook, Level } from "./orderbook.ts";

function dispose(off: () => void) {
  if (getCurrentScope()) onScopeDispose(off);
}

export function useTick<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): Readonly<ShallowRef<number>> {
  const id = store.id(symbol);
  const f = store.field(field);
  const r = shallowRef(store.data[id * store.stride + f]!);
  dispose(store.subscribe(id, () => { r.value = store.data[id * store.stride + f]!; }));
  return r;
}

export function useQuote<F extends string>(store: TickStore<F>, symbol: SymbolRef): Readonly<ShallowRef<Record<F, number>>> {
  const r = shallowRef(store.row(symbol));
  dispose(store.subscribe(symbol, () => { r.value = store.row(symbol); }));
  return r;
}

export function useBook(book: OrderBook, depth = 20): Readonly<ShallowRef<{ bids: Level[]; asks: Level[] }>> {
  const read = () => ({ bids: book.levels("bid", depth, []), asks: book.levels("ask", depth, []) });
  const r = shallowRef(read());
  dispose(book.subscribe(() => { r.value = read(); }));
  return r;
}
