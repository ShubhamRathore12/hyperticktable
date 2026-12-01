import { defaultSchedule, reportListenerError, type Schedule } from "./scheduler.ts";

export type SymbolRef = string | number;
export type Listener = (id: number) => void;
export type BatchListener = (ids: Int32Array, count: number) => void;

export interface TickStoreOptions<F extends string> {
  /** Numeric fields per symbol, e.g. ["bid", "ask", "last", "volume"]. */
  fields: readonly F[];
  /** Initial symbol capacity (grows automatically). */
  capacity?: number;
  /** When to deliver notifications. Default: once per animation frame. */
  schedule?: Schedule;
}

/**
 * Columnar, allocation-free store for live market data.
 *
 * - Values live in one Float64Array (row = symbol, column = field).
 * - Any number of writes to a symbol between frames => ONE notification.
 * - Symbols are interned to integer ids; hot paths can use ids directly.
 */
export class TickStore<F extends string = string> {
  readonly fields: readonly F[];
  readonly stride: number;
  /** Raw values, `data[id * stride + fieldIndex]`. Reallocated on growth: don't cache it. */
  data: Float64Array;
  /** Direction of the last change per cell: 1 up, -1 down, 0 none. */
  dir: Int8Array;

  /** Total writes that changed a value. */
  ticks = 0;
  /** Total flushes delivered. */
  flushes = 0;

  private readonly fieldIdx = new Map<string, number>();
  private readonly ids = new Map<string, number>();
  private names: string[] = [];
  private cap: number;
  private versions: Uint32Array;
  private dirty: Uint8Array;
  private dirtyA: Int32Array;
  private dirtyB: Int32Array;
  private dirtyCount = 0;
  private subs: Array<Listener[] | undefined> = [];
  private batchSubs: BatchListener[] = [];
  private scheduled = false;
  private schedule: Schedule;
  /** Bumped by setSchedule so a pending delivery from the old schedule is ignored. */
  private gen = 0;

  constructor(opts: TickStoreOptions<F>) {
    if (!opts.fields.length) throw new Error("hypertick: at least one field is required");
    this.fields = opts.fields;
    this.stride = opts.fields.length;
    opts.fields.forEach((f, i) => this.fieldIdx.set(f, i));
    this.schedule = opts.schedule ?? defaultSchedule;
    this.cap = Math.max(16, opts.capacity ?? 256);
    this.data = new Float64Array(this.cap * this.stride).fill(NaN);
    this.dir = new Int8Array(this.cap * this.stride);
    this.versions = new Uint32Array(this.cap);
    this.dirty = new Uint8Array(this.cap);
    this.dirtyA = new Int32Array(this.cap);
    this.dirtyB = new Int32Array(this.cap);
  }

  // ---------------------------------------------------------------- symbols

  /** Intern a symbol and return its integer id (creates it if missing). */
  id(symbol: SymbolRef): number {
    if (typeof symbol === "number") return symbol;
    let id = this.ids.get(symbol);
    if (id === undefined) {
      id = this.names.length;
      if (id >= this.cap) this.grow(this.cap * 2);
      this.names.push(symbol);
      this.ids.set(symbol, id);
    }
    return id;
  }

  has(symbol: string): boolean {
    return this.ids.has(symbol);
  }

  symbol(id: number): string {
    return this.names[id]!;
  }

  symbols(): readonly string[] {
    return this.names;
  }

  get size(): number {
    return this.names.length;
  }

  /** Column index of a field name. */
  field(name: F | number): number {
    if (typeof name === "number") return name;
    const i = this.fieldIdx.get(name);
    if (i === undefined) throw new Error(`hypertick: unknown field "${name}"`);
    return i;
  }

  // ----------------------------------------------------------------- writes

  /** Write one value. No-op (and no notification) if unchanged. */
  set(symbol: SymbolRef, field: F | number, value: number): void {
    const id = this.id(symbol);
    const i = id * this.stride + this.field(field);
    const old = this.data[i]!;
    if (old === value || (value !== value && old !== old)) return;
    this.data[i] = value;
    this.dir[i] = value > old ? 1 : value < old ? -1 : 0;
    this.ticks++;
    this.mark(id);
  }

  /** Write several fields of one symbol. */
  update(symbol: SymbolRef, values: Partial<Record<F, number>>): void {
    const id = this.id(symbol);
    for (const k in values) {
      const v = values[k as F];
      if (v !== undefined) this.set(id, k as F, v);
    }
  }

  /**
   * Fastest path: write a full row from a packed numeric buffer.
   * NaN entries mean "unchanged". Used by worker feeds.
   */
  setPacked(id: number, src: ArrayLike<number>, offset = 0): void {
    const base = id * this.stride;
    const data = this.data;
    let changed = false;
    for (let f = 0; f < this.stride; f++) {
      const v = src[offset + f]!;
      if (v !== v) continue;
      const old = data[base + f]!;
      if (old === v) continue;
      data[base + f] = v;
      this.dir[base + f] = v > old ? 1 : v < old ? -1 : 0;
      this.ticks++;
      changed = true;
    }
    if (changed) this.mark(id);
  }

  // ------------------------------------------------------------------ reads

  get(symbol: SymbolRef, field: F | number): number {
    const id = typeof symbol === "number" ? symbol : this.ids.get(symbol);
    if (id === undefined) return NaN;
    return this.data[id * this.stride + this.field(field)]!;
  }

  /** 1 if the last change went up, -1 if down, 0 otherwise. */
  direction(symbol: SymbolRef, field: F | number): number {
    const id = typeof symbol === "number" ? symbol : this.ids.get(symbol);
    if (id === undefined) return 0;
    return this.dir[id * this.stride + this.field(field)]!;
  }

  /** Monotonic counter bumped once per delivered change of the symbol. */
  version(symbol: SymbolRef): number {
    const id = typeof symbol === "number" ? symbol : this.ids.get(symbol);
    return id === undefined ? 0 : this.versions[id]!;
  }

  /** Allocate a plain object for one symbol (use for non-hot paths). */
  row(symbol: SymbolRef): Record<F, number> {
    const id = this.id(symbol);
    const out = {} as Record<F, number>;
    const base = id * this.stride;
    for (let f = 0; f < this.stride; f++) out[this.fields[f]!] = this.data[base + f]!;
    return out;
  }

  // ---------------------------------------------------------- subscriptions

  /** Called at most once per flush when the symbol changed. */
  subscribe(symbol: SymbolRef, listener: Listener): () => void {
    const id = this.id(symbol);
    const cur = this.subs[id];
    this.subs[id] = cur ? [...cur, listener] : [listener];
    return () => {
      const list = this.subs[id];
      if (!list) return;
      const next = list.filter((l) => l !== listener);
      this.subs[id] = next.length ? next : undefined;
    };
  }

  /** Called once per flush with every symbol id that changed. Ideal for grids/canvas. */
  subscribeBatch(listener: BatchListener): () => void {
    this.batchSubs = [...this.batchSubs, listener];
    return () => {
      this.batchSubs = this.batchSubs.filter((l) => l !== listener);
    };
  }

  /**
   * Change how often subscribers are notified, at runtime (e.g. a user-chosen
   * "update every 500 ms"). Writes are never delayed or dropped; only delivery is paced.
   * A delivery pending under the old schedule is moved to the new one.
   */
  setSchedule(schedule: Schedule): void {
    this.schedule = schedule;
    this.gen++;
    if (this.scheduled) this.request();
  }

  private request(): void {
    const g = this.gen;
    this.schedule(() => { if (g === this.gen) this.flush(); });
  }

  /** Deliver pending notifications now. Called automatically by the schedule. */
  flush(): void {
    this.scheduled = false;
    const count = this.dirtyCount;
    if (count === 0) return;
    // Double-buffer so listeners may write during delivery.
    const list = this.dirtyA;
    this.dirtyA = this.dirtyB;
    this.dirtyB = list;
    this.dirtyCount = 0;
    this.flushes++;

    for (let i = 0; i < count; i++) {
      const id = list[i]!;
      this.dirty[id] = 0;
      this.versions[id]!++;
    }
    for (let i = 0; i < count; i++) {
      const subs = this.subs[list[i]!];
      if (!subs) continue;
      for (let j = 0; j < subs.length; j++) {
        try { subs[j]!(list[i]!); } catch (e) { reportListenerError(e); }
      }
    }
    const batch = this.batchSubs;
    for (let j = 0; j < batch.length; j++) {
      try { batch[j]!(list, count); } catch (e) { reportListenerError(e); }
    }
  }

  // --------------------------------------------------------------- internal

  private mark(id: number): void {
    if (this.dirty[id]) return;
    this.dirty[id] = 1;
    this.dirtyA[this.dirtyCount++] = id;
    if (!this.scheduled) {
      this.scheduled = true;
      this.request();
    }
  }

  private grow(cap: number): void {
    const data = new Float64Array(cap * this.stride).fill(NaN);
    data.set(this.data);
    this.data = data;
    const dir = new Int8Array(cap * this.stride);
    dir.set(this.dir);
    this.dir = dir;
    const versions = new Uint32Array(cap);
    versions.set(this.versions);
    this.versions = versions;
    const dirty = new Uint8Array(cap);
    dirty.set(this.dirty);
    this.dirty = dirty;
    const a = new Int32Array(cap);
    a.set(this.dirtyA);
    this.dirtyA = a;
    this.dirtyB = new Int32Array(cap);
    this.cap = cap;
  }
}

export function createTickStore<F extends string>(opts: TickStoreOptions<F>): TickStore<F> {
  return new TickStore(opts);
}
