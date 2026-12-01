import { Notifier, type Schedule } from "./scheduler.ts";

/** Fixed-capacity columnar ring buffer of numbers. Oldest rows are overwritten. */
export class RingBuffer {
  readonly capacity: number;
  readonly columns: number;
  readonly data: Float64Array;
  private head = 0; // next write slot
  private count = 0;

  constructor(capacity: number, columns = 1) {
    this.capacity = capacity;
    this.columns = columns;
    this.data = new Float64Array(capacity * columns);
  }

  get length(): number {
    return this.count;
  }

  /** Append a row; returns its slot. */
  push(...values: number[]): number {
    const slot = this.head;
    this.data.set(values, slot * this.columns);
    this.head = (slot + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    return slot;
  }

  /** Physical slot of logical index i (0 = oldest, -1 = newest). */
  slot(i: number): number {
    if (i < 0) i += this.count;
    return (this.head - this.count + i + this.capacity) % this.capacity;
  }

  get(i: number, col = 0): number {
    if (i >= this.count || i < -this.count) return NaN;
    return this.data[this.slot(i) * this.columns + col]!;
  }

  setAt(i: number, col: number, v: number): void {
    this.data[this.slot(i) * this.columns + col] = v;
  }

  /** Copy one column, oldest first, into `out`. */
  column(col: number, out: Float64Array = new Float64Array(this.count)): Float64Array {
    for (let i = 0; i < this.count; i++) out[i] = this.data[this.slot(i) * this.columns + col]!;
    return out;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
  }
}

export const T = 0, O = 1, H = 2, L = 3, C = 4, V = 5;

export interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number }

export interface CandleSeriesOptions {
  /** Bucket size in ms (e.g. 60_000 for 1m). */
  interval: number;
  /** Max candles kept. Default 2000. */
  capacity?: number;
  schedule?: Schedule;
}

/** Aggregates trades into OHLCV candles with frame-coalesced notifications. */
export class CandleSeries {
  readonly interval: number;
  readonly buf: RingBuffer;
  version = 0;
  private readonly notifier: Notifier;

  constructor(opts: CandleSeriesOptions) {
    this.interval = opts.interval;
    this.buf = new RingBuffer(opts.capacity ?? 2000, 6);
    this.notifier = new Notifier(opts.schedule);
    this.notifier.subscribe(() => { this.version++; });
  }

  get length(): number {
    return this.buf.length;
  }

  addTrade(time: number, price: number, size = 0): void {
    const bucket = time - (time % this.interval);
    const b = this.buf;
    const lastT = b.length ? b.get(-1, T) : -Infinity;
    if (bucket > lastT) {
      b.push(bucket, price, price, price, price, size);
    } else if (bucket === lastT) {
      if (price > b.get(-1, H)) b.setAt(-1, H, price);
      if (price < b.get(-1, L)) b.setAt(-1, L, price);
      b.setAt(-1, C, price);
      b.setAt(-1, V, b.get(-1, V) + size);
    } else {
      return; // late trade for an evicted/closed bucket: ignore
    }
    this.notifier.notify();
  }

  /** Read candle i (0 oldest, -1 newest). */
  at(i: number, out: Partial<Candle> = {}): Candle {
    const b = this.buf;
    out.time = b.get(i, T); out.open = b.get(i, O); out.high = b.get(i, H);
    out.low = b.get(i, L); out.close = b.get(i, C); out.volume = b.get(i, V);
    return out as Candle;
  }

  toArray(): Candle[] {
    const res: Candle[] = [];
    for (let i = 0; i < this.buf.length; i++) res.push(this.at(i));
    return res;
  }

  subscribe(fn: () => void): () => void {
    return this.notifier.subscribe(fn);
  }

  /** Change how often subscribers are notified (e.g. every(500)). */
  setSchedule(schedule: Schedule): void {
    this.notifier.setSchedule(schedule);
  }

  flush(): void {
    this.notifier.flush();
  }
}
