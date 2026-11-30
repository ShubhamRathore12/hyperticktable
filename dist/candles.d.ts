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
export declare const CANDLE_COLUMNS: readonly ["time", "open", "high", "low", "close", "volume", "vwap", "trades"];
export declare const CANDLE_STRIDE: 8;
export interface CandleRecorderOptions {
    /** Base bar size in ms (1000 = 1s bars, 60000 = 1m bars). */
    interval: number;
    /** Max bars kept per symbol (oldest dropped after). */
    maxBars: number;
    /** Record every symbol (true) or only ones passed to `track()` (false). Default false. */
    trackAll?: boolean;
    /** Initial per-symbol allocation; grows ×2 up to maxBars. Default 64. */
    initialBars?: number;
}
export interface Coverage {
    from: number;
    to: number;
    bars: number;
}
export declare class CandleRecorder {
    readonly interval: number;
    readonly maxBars: number;
    readonly trackAll: boolean;
    private readonly initial;
    private series;
    private tracked;
    private trackedSince;
    constructor(opts: CandleRecorderOptions);
    /** Start recording a symbol (no-op when trackAll). */
    track(id: number, now?: number): void;
    untrack(id: number): void;
    isTracked(id: number): boolean;
    /** Time recording started for a symbol (first tick when trackAll). */
    since(id: number): number;
    /** Feed one trade/tick. `size` is the traded quantity of this tick. */
    trade(id: number, time: number, price: number, size?: number): void;
    /** Oldest/newest bar time recorded for a symbol. */
    coverage(id: number): Coverage | null;
    /**
     * Candles for bars whose start time is in [from, to), aggregated to `timeframe`
     * (a multiple of `interval`). `alignOffset` shifts bucket boundaries, e.g. the
     * local UTC offset in ms so hourly candles start on local hours.
     * Returns packed rows of CANDLE_STRIDE: time, open, high, low, close, volume, vwap, trades.
     */
    range(id: number, from: number, to: number, timeframe?: number, alignOffset?: number): Float64Array;
    /** Approximate bytes held (for diagnostics). */
    bytes(): number;
    private grow;
}
/** Unpack `range()` output into objects (non-hot path). */
export declare function unpackCandles(rows: Float64Array): Array<Record<(typeof CANDLE_COLUMNS)[number], number>>;
