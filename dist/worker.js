export function runFeedWorker(opts) {
    const stride = opts.fields.length;
    const fieldIdx = new Map(opts.fields.map((f, i) => [f, i]));
    const ids = new Map();
    let newNames = [];
    let cap = 256;
    let pending = new Float64Array(cap * stride).fill(NaN);
    let dirty = new Uint8Array(cap);
    let dirtyList = new Int32Array(cap);
    let dirtyCount = 0;
    const scope = globalThis;
    const grow = () => {
        cap *= 2;
        const p = new Float64Array(cap * stride).fill(NaN);
        p.set(pending);
        pending = p;
        const d = new Uint8Array(cap);
        d.set(dirty);
        dirty = d;
        const l = new Int32Array(cap);
        l.set(dirtyList);
        dirtyList = l;
    };
    const emit = (symbol, values) => {
        let id = ids.get(symbol);
        if (id === undefined) {
            id = ids.size;
            ids.set(symbol, id);
            newNames.push(symbol);
            if (id >= cap)
                grow();
        }
        const base = id * stride;
        for (const k in values) {
            const f = fieldIdx.get(k);
            const v = values[k];
            if (f !== undefined && v !== undefined)
                pending[base + f] = v;
        }
        if (!dirty[id]) {
            dirty[id] = 1;
            dirtyList[dirtyCount++] = id;
        }
    };
    const flush = () => {
        if (dirtyCount === 0 && newNames.length === 0)
            return;
        const rowLen = stride + 1;
        const buf = new Float64Array(dirtyCount * rowLen);
        for (let i = 0; i < dirtyCount; i++) {
            const id = dirtyList[i];
            const base = id * stride;
            buf[i * rowLen] = id;
            for (let f = 0; f < stride; f++) {
                buf[i * rowLen + 1 + f] = pending[base + f];
                pending[base + f] = NaN;
            }
            dirty[id] = 0;
        }
        dirtyCount = 0;
        const msg = { names: newNames, buf };
        newNames = [];
        scope.postMessage(msg, [buf.buffer]);
    };
    let timer = setInterval(flush, opts.flushMs ?? 16);
    const cleanup = opts.connect(emit);
    const stop = () => {
        clearInterval(timer);
        if (cleanup)
            cleanup();
    };
    return Object.assign(stop, {
        setFlushMs(ms) {
            clearInterval(timer);
            timer = setInterval(flush, Math.max(4, ms));
        },
    });
}
/** Main thread: pipe a feed worker into a TickStore. Fields must match in order. */
export function attachWorker(worker, store) {
    const map = []; // worker id -> store id
    const rowLen = store.stride + 1;
    const onMessage = (ev) => {
        const msg = ev.data;
        if (!msg || !(msg.buf instanceof Float64Array))
            return;
        for (let i = 0; i < msg.names.length; i++)
            map.push(store.id(msg.names[i]));
        const buf = msg.buf;
        for (let o = 0; o < buf.length; o += rowLen)
            store.setPacked(map[buf[o]], buf, o + 1);
    };
    worker.addEventListener("message", onMessage);
    return () => worker.removeEventListener("message", onMessage);
}
