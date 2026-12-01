import { Notifier } from "./scheduler.js";
/** Fixed-capacity columnar ring buffer of numbers. Oldest rows are overwritten. */
export class RingBuffer {
    capacity;
    columns;
    data;
    head = 0; // next write slot
    count = 0;
    constructor(capacity, columns = 1) {
        this.capacity = capacity;
        this.columns = columns;
        this.data = new Float64Array(capacity * columns);
    }
    get length() {
        return this.count;
    }
    /** Append a row; returns its slot. */
    push(...values) {
        const slot = this.head;
        this.data.set(values, slot * this.columns);
        this.head = (slot + 1) % this.capacity;
        if (this.count < this.capacity)
            this.count++;
        return slot;
    }
    /** Physical slot of logical index i (0 = oldest, -1 = newest). */
    slot(i) {
        if (i < 0)
            i += this.count;
        return (this.head - this.count + i + this.capacity) % this.capacity;
    }
    get(i, col = 0) {
        if (i >= this.count || i < -this.count)
            return NaN;
        return this.data[this.slot(i) * this.columns + col];
    }
    setAt(i, col, v) {
        this.data[this.slot(i) * this.columns + col] = v;
    }
    /** Copy one column, oldest first, into `out`. */
    column(col, out = new Float64Array(this.count)) {
        for (let i = 0; i < this.count; i++)
            out[i] = this.data[this.slot(i) * this.columns + col];
        return out;
    }
    clear() {
        this.head = 0;
        this.count = 0;
    }
}
export const T = 0, O = 1, H = 2, L = 3, C = 4, V = 5;
/** Aggregates trades into OHLCV candles with frame-coalesced notifications. */
export class CandleSeries {
    interval;
    buf;
    version = 0;
    notifier;
    constructor(opts) {
        this.interval = opts.interval;
        this.buf = new RingBuffer(opts.capacity ?? 2000, 6);
        this.notifier = new Notifier(opts.schedule);
        this.notifier.subscribe(() => { this.version++; });
    }
    get length() {
        return this.buf.length;
    }
    addTrade(time, price, size = 0) {
        const bucket = time - (time % this.interval);
        const b = this.buf;
        const lastT = b.length ? b.get(-1, T) : -Infinity;
        if (bucket > lastT) {
            b.push(bucket, price, price, price, price, size);
        }
        else if (bucket === lastT) {
            if (price > b.get(-1, H))
                b.setAt(-1, H, price);
            if (price < b.get(-1, L))
                b.setAt(-1, L, price);
            b.setAt(-1, C, price);
            b.setAt(-1, V, b.get(-1, V) + size);
        }
        else {
            return; // late trade for an evicted/closed bucket: ignore
        }
        this.notifier.notify();
    }
    /** Read candle i (0 oldest, -1 newest). */
    at(i, out = {}) {
        const b = this.buf;
        out.time = b.get(i, T);
        out.open = b.get(i, O);
        out.high = b.get(i, H);
        out.low = b.get(i, L);
        out.close = b.get(i, C);
        out.volume = b.get(i, V);
        return out;
    }
    toArray() {
        const res = [];
        for (let i = 0; i < this.buf.length; i++)
            res.push(this.at(i));
        return res;
    }
    subscribe(fn) {
        return this.notifier.subscribe(fn);
    }
    /** Change how often subscribers are notified (e.g. every(500)). */
    setSchedule(schedule) {
        this.notifier.setSchedule(schedule);
    }
    flush() {
        this.notifier.flush();
    }
}
