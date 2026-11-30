/** Vue 3 adapter (composables). Refs update at most once per frame. */
import { getCurrentScope, onScopeDispose, shallowRef } from "vue";
function dispose(off) {
    if (getCurrentScope())
        onScopeDispose(off);
}
export function useTick(store, symbol, field) {
    const id = store.id(symbol);
    const f = store.field(field);
    const r = shallowRef(store.data[id * store.stride + f]);
    dispose(store.subscribe(id, () => { r.value = store.data[id * store.stride + f]; }));
    return r;
}
export function useQuote(store, symbol) {
    const r = shallowRef(store.row(symbol));
    dispose(store.subscribe(symbol, () => { r.value = store.row(symbol); }));
    return r;
}
export function useBook(book, depth = 20) {
    const read = () => ({ bids: book.levels("bid", depth, []), asks: book.levels("ask", depth, []) });
    const r = shallowRef(read());
    dispose(book.subscribe(() => { r.value = read(); }));
    return r;
}
