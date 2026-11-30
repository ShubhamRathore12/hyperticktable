let keys = new Float64Array(0);
/**
 * Return `ids` sorted by `by`. NaN values always go last.
 * Sorts in place into `out` (defaults to a copy of `ids`).
 */
export function sortIds(store, by, dir = 1, ids, out) {
    const n = ids ? ids.length : store.size;
    const res = out && out.length === n ? out : new Int32Array(n);
    if (ids)
        for (let i = 0; i < n; i++)
            res[i] = ids[i];
    else
        for (let i = 0; i < n; i++)
            res[i] = i;
    if (keys.length < store.size)
        keys = new Float64Array(Math.max(store.size, keys.length * 2));
    if (typeof by === "function") {
        for (let i = 0; i < n; i++)
            keys[res[i]] = by(res[i]);
    }
    else {
        const f = store.field(by);
        const data = store.data;
        const stride = store.stride;
        for (let i = 0; i < n; i++)
            keys[res[i]] = data[res[i] * stride + f];
    }
    const k = keys;
    res.sort((a, b) => {
        const x = k[a];
        const y = k[b];
        if (x !== x)
            return y !== y ? a - b : 1;
        if (y !== y)
            return -1;
        return x === y ? a - b : (x - y) * dir;
    });
    return res;
}
/** A live sorted list of ids over a TickStore. */
export class SortedView {
    order;
    by;
    dir;
    store;
    ids;
    onChange;
    interval;
    dirty = false;
    timer;
    off;
    constructor(store, opts) {
        this.store = store;
        this.by = opts.by;
        this.dir = opts.dir ?? 1;
        this.ids = opts.ids;
        this.onChange = opts.onChange;
        this.interval = opts.interval ?? 1000;
        this.order = sortIds(store, this.by, this.dir, this.ids);
        this.off = store.subscribeBatch(() => { this.dirty = true; });
        this.setInterval(this.interval);
    }
    /** Change the sort key/direction and re-sort immediately. */
    sort(by, dir = this.dir) {
        this.by = by;
        this.dir = dir;
        return this.refresh(true);
    }
    /** Change how often live re-sorting runs (0 disables). */
    setInterval(ms) {
        this.interval = ms;
        clearInterval(this.timer);
        this.timer = ms > 0 ? setInterval(() => { if (this.dirty)
            this.refresh(); }, ms) : undefined;
    }
    /** Re-sort now. Notifies only if the order changed (or `force`). */
    refresh(force = false) {
        this.dirty = false;
        const prev = this.order;
        const next = sortIds(this.store, this.by, this.dir, this.ids);
        let changed = force || next.length !== prev.length;
        for (let i = 0; !changed && i < next.length; i++)
            if (next[i] !== prev[i])
                changed = true;
        if (changed) {
            this.order = next;
            this.onChange?.(next);
        }
        return this.order;
    }
    destroy() {
        clearInterval(this.timer);
        this.off();
    }
}
