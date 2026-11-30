export function tick(store, symbol, field) {
    const id = store.id(symbol);
    const f = store.field(field);
    return {
        subscribe(run) {
            run(store.data[id * store.stride + f]);
            return store.subscribe(id, () => run(store.data[id * store.stride + f]));
        },
    };
}
export function quote(store, symbol) {
    return {
        subscribe(run) {
            run(store.row(symbol));
            return store.subscribe(symbol, () => run(store.row(symbol)));
        },
    };
}
export function book(b, depth = 20) {
    const read = () => ({ bids: b.levels("bid", depth, []), asks: b.levels("ask", depth, []) });
    return {
        subscribe(run) {
            run(read());
            return b.subscribe(() => run(read()));
        },
    };
}
