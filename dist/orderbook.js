import { Notifier } from "./scheduler.js";
/** One side of a book: sorted parallel typed arrays, binary-searched. */
export class BookSide {
    prices;
    sizes;
    length = 0;
    descending;
    constructor(descending, capacity = 64) {
        this.descending = descending;
        this.prices = new Float64Array(capacity);
        this.sizes = new Float64Array(capacity);
    }
    /** Index of `price`, or -(insertionPoint + 1) if absent. */
    indexOf(price) {
        let lo = 0;
        let hi = this.length - 1;
        const p = this.prices;
        const desc = this.descending;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const v = p[mid];
            if (v === price)
                return mid;
            if (desc ? v > price : v < price)
                lo = mid + 1;
            else
                hi = mid - 1;
        }
        return -(lo + 1);
    }
    /** Set the size at a price level; size <= 0 removes the level. */
    set(price, size) {
        const i = this.indexOf(price);
        if (i >= 0) {
            if (size > 0)
                this.sizes[i] = size;
            else {
                this.prices.copyWithin(i, i + 1, this.length);
                this.sizes.copyWithin(i, i + 1, this.length);
                this.length--;
            }
            return;
        }
        if (size <= 0)
            return;
        const at = -i - 1;
        if (this.length === this.prices.length)
            this.grow();
        this.prices.copyWithin(at + 1, at, this.length);
        this.sizes.copyWithin(at + 1, at, this.length);
        this.prices[at] = price;
        this.sizes[at] = size;
        this.length++;
    }
    sizeAt(price) {
        const i = this.indexOf(price);
        return i >= 0 ? this.sizes[i] : 0;
    }
    get best() {
        return this.length ? this.prices[0] : NaN;
    }
    clear() {
        this.length = 0;
    }
    /** Keep only the best `n` levels. */
    truncate(n) {
        if (this.length > n)
            this.length = n;
    }
    grow() {
        const cap = this.prices.length * 2;
        const p = new Float64Array(cap);
        p.set(this.prices);
        const s = new Float64Array(cap);
        s.set(this.sizes);
        this.prices = p;
        this.sizes = s;
    }
}
/** L2 order book with frame-coalesced notifications. */
export class OrderBook {
    bids = new BookSide(true);
    asks = new BookSide(false);
    /** Bumped once per delivered change. */
    version = 0;
    notifier;
    maxDepth;
    constructor(opts = {}) {
        this.notifier = new Notifier(opts.schedule);
        this.maxDepth = opts.maxDepth ?? Infinity;
        this.notifier.subscribe(() => { this.version++; });
    }
    side(s) {
        return s === "bid" || s === "buy" || s === 0 ? this.bids : this.asks;
    }
    /** Apply one level update (size 0 deletes). */
    apply(side, price, size) {
        const s = this.side(side);
        s.set(price, size);
        if (s.length > this.maxDepth)
            s.truncate(this.maxDepth);
        this.notifier.notify();
    }
    /** Replace the whole book from [price, size] pairs. */
    snapshot(bids, asks) {
        this.bids.clear();
        this.asks.clear();
        for (let i = 0; i < bids.length; i++)
            this.bids.set(bids[i][0], bids[i][1]);
        for (let i = 0; i < asks.length; i++)
            this.asks.set(asks[i][0], asks[i][1]);
        this.bids.truncate(this.maxDepth);
        this.asks.truncate(this.maxDepth);
        this.notifier.notify();
    }
    get bestBid() { return this.bids.best; }
    get bestAsk() { return this.asks.best; }
    get spread() { return this.asks.best - this.bids.best; }
    get mid() { return (this.asks.best + this.bids.best) / 2; }
    /** Top `n` levels of a side with cumulative totals. Reuses `out` to avoid allocation. */
    levels(side, n, out = []) {
        const s = this.side(side);
        const len = Math.min(n, s.length);
        let total = 0;
        for (let i = 0; i < len; i++) {
            total += s.sizes[i];
            const l = out[i];
            if (l) {
                l.price = s.prices[i];
                l.size = s.sizes[i];
                l.total = total;
            }
            else
                out[i] = { price: s.prices[i], size: s.sizes[i], total };
        }
        out.length = len;
        return out;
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
