/**
 * CandleRecorder — records the broadcast (tick feed) into OHLCV candles for
 * many symbols at once, with bounded memory, and answers range queries at any
 * timeframe that is a multiple of the base interval.
 *
 * Designed to run where every tick is visible (e.g. inside a feed worker), so
 * candles carry true tick-level high/low, volume, VWAP and trade counts.
 *
 *   const rec = new CandleRecorder({ interval: 60_000, maxBars: 1440, trackAll: true });
 *   rec.trade(id, Date.now(), price, size);            // per tick
 *   rec.range(id, from, to, 5 * 60_000);               // 5-minute candles in [from, to]
 */
/** Columns of a packed candle row returned by `range()`. */
export const CANDLE_COLUMNS = ["time", "open", "high", "low", "close", "volume", "vwap", "trades"];
export const CANDLE_STRIDE = CANDLE_COLUMNS.length;
const O = 0, H = 1, L = 2, C = 3, V = 4, PV = 5, N = 6, W = 7; // stored per bar (W = width)
export class CandleRecorder {
    interval;
    maxBars;
    trackAll;
    initial;
    series = [];
    tracked = new Set();
    trackedSince = new Map();
    constructor(opts) {
        if (!(opts.interval > 0))
            throw new Error("hypertick: interval must be > 0");
        this.interval = opts.interval;
        this.maxBars = Math.max(1, opts.maxBars);
        this.trackAll = !!opts.trackAll;
        this.initial = Math.min(this.maxBars, opts.initialBars ?? 64);
    }
    /** Start recording a symbol (no-op when trackAll). */
    track(id, now = Date.now()) {
        if (!this.tracked.has(id)) {
            this.tracked.add(id);
            this.trackedSince.set(id, now);
        }
    }
    untrack(id) {
        this.tracked.delete(id);
        this.trackedSince.delete(id);
        this.series[id] = undefined;
    }
    isTracked(id) {
        return this.trackAll || this.tracked.has(id);
    }
    /** Time recording started for a symbol (first tick when trackAll). */
    since(id) {
        return this.trackedSince.get(id) ?? (this.coverage(id)?.from ?? NaN);
    }
    /** Feed one trade/tick. `size` is the traded quantity of this tick. */
    trade(id, time, price, size = 0) {
        if (price !== price || (!this.trackAll && !this.tracked.has(id)))
            return;
        const bucket = time - (time % this.interval);
        let s = this.series[id];
        if (!s) {
            s = { cap: this.initial, count: 0, head: 0, time: new Float64Array(this.initial), data: new Float64Array(this.initial * W) };
            this.series[id] = s;
        }
        if (s.count) {
            const last = (s.head - 1 + s.cap) % s.cap;
            const lastT = s.time[last];
            if (bucket === lastT) {
                const b = last * W, d = s.data;
                if (price > d[b + H])
                    d[b + H] = price;
                if (price < d[b + L])
                    d[b + L] = price;
                d[b + C] = price;
                d[b + V] += size;
                d[b + PV] += price * size;
                d[b + N]++;
                return;
            }
            if (bucket < lastT)
                return; // late tick for a closed bar
        }
        if (s.count === s.cap && s.cap < this.maxBars)
            this.grow(s);
        const slot = s.head;
        s.time[slot] = bucket;
        const b = slot * W, d = s.data;
        d[b + O] = d[b + H] = d[b + L] = d[b + C] = price;
        d[b + V] = size;
        d[b + PV] = price * size;
        d[b + N] = 1;
        s.head = (slot + 1) % s.cap;
        if (s.count < s.cap)
            s.count++;
    }
    /** Oldest/newest bar time recorded for a symbol. */
    coverage(id) {
        const s = this.series[id];
        if (!s || !s.count)
            return null;
        const first = (s.head - s.count + s.cap) % s.cap;
        const last = (s.head - 1 + s.cap) % s.cap;
        return { from: s.time[first], to: s.time[last] + this.interval, bars: s.count };
    }
    /**
     * Candles for bars whose start time is in [from, to), aggregated to `timeframe`
     * (a multiple of `interval`). `alignOffset` shifts bucket boundaries, e.g. the
     * local UTC offset in ms so hourly candles start on local hours.
     * Returns packed rows of CANDLE_STRIDE: time, open, high, low, close, volume, vwap, trades.
     */
    range(id, from, to, timeframe = this.interval, alignOffset = 0) {
        if (timeframe % this.interval !== 0)
            throw new Error(`hypertick: timeframe ${timeframe} is not a multiple of ${this.interval}`);
        const s = this.series[id];
        if (!s || !s.count)
            return new Float64Array(0);
        const out = [];
        let key = NaN, o = 0, h = 0, l = 0, c = 0, v = 0, pv = 0, n = 0;
        const flush = () => {
            if (key === key)
                out.push(key, o, h, l, c, v, v > 0 ? pv / v : c, n);
        };
        for (let k = 0; k < s.count; k++) {
            const slot = (s.head - s.count + k + s.cap * 2) % s.cap;
            const t = s.time[slot];
            if (t < from || t >= to)
                continue;
            const b = slot * W;
            const d = s.data;
            const kk = t - ((((t + alignOffset) % timeframe) + timeframe) % timeframe);
            if (kk !== key) {
                flush();
                key = kk;
                o = d[b + O];
                h = d[b + H];
                l = d[b + L];
                c = d[b + C];
                v = d[b + V];
                pv = d[b + PV];
                n = d[b + N];
            }
            else {
                if (d[b + H] > h)
                    h = d[b + H];
                if (d[b + L] < l)
                    l = d[b + L];
                c = d[b + C];
                v += d[b + V];
                pv += d[b + PV];
                n += d[b + N];
            }
        }
        flush();
        return Float64Array.from(out);
    }
    /** Approximate bytes held (for diagnostics). */
    bytes() {
        let total = 0;
        for (const s of this.series)
            if (s)
                total += s.time.byteLength + s.data.byteLength;
        return total;
    }
    grow(s) {
        // Only called while not yet wrapped (count === cap < maxBars), so data is linear.
        const cap = Math.min(this.maxBars, s.cap * 2);
        const time = new Float64Array(cap);
        time.set(s.time);
        const data = new Float64Array(cap * W);
        data.set(s.data);
        s.time = time;
        s.data = data;
        s.head = s.count;
        s.cap = cap;
    }
}
/** Unpack `range()` output into objects (non-hot path). */
export function unpackCandles(rows) {
    const out = [];
    for (let i = 0; i < rows.length; i += CANDLE_STRIDE) {
        out.push({ time: rows[i], open: rows[i + 1], high: rows[i + 2], low: rows[i + 3], close: rows[i + 4], volume: rows[i + 5], vwap: rows[i + 6], trades: rows[i + 7] });
    }
    return out;
}
