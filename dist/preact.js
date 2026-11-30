/** Preact adapter (hooks). For zero re-render cells use `bindTick` from "hypertick/dom" in a ref. */
import { useEffect, useMemo, useState } from "preact/hooks";
export function useTick(store, symbol, field) {
    const [v, setV] = useState(() => store.get(symbol, field));
    useEffect(() => {
        const id = store.id(symbol);
        const f = store.field(field);
        setV(store.data[id * store.stride + f]);
        return store.subscribe(id, () => setV(store.data[id * store.stride + f]));
    }, [store, symbol, field]);
    return v;
}
export function useQuote(store, symbol) {
    const [v, setV] = useState(() => store.version(symbol));
    useEffect(() => store.subscribe(symbol, () => setV(store.version(symbol))), [store, symbol]);
    return useMemo(() => store.row(symbol), [store, symbol, v]);
}
export function useBook(book, depth = 20) {
    const [v, setV] = useState(book.version);
    useEffect(() => book.subscribe(() => setV(book.version)), [book]);
    return useMemo(() => ({ bids: book.levels("bid", depth), asks: book.levels("ask", depth) }), [book, depth, v]);
}
