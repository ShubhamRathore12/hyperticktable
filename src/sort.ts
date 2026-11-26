/**
 * Fast sorting for live data.
 *
 * - `sortIds` sorts symbol ids by a field using a typed key array (no object allocation).
 * - `SortedView` keeps an order up to date while ticks stream in, re-sorting at most
 *   every `interval` ms and only notifying when the order actually changed.
 * - `reorderChildren` (in "hypertick/dom") applies a new order with the minimum DOM moves.
 */
import type { TickStore } from "./store.ts";

/** Sort key: a field name, a field index, or a function id -> number (e.g. alphabetical rank). */
export type SortBy<F extends string> = F | number | ((id: number) => number);
export type SortDir = 1 | -1;

let keys = new Float64Array(0);

/**
 * Return `ids` sorted by `by`. NaN values always go last.
 * Sorts in place into `out` (defaults to a copy of `ids`).
 */
export function sortIds<F extends string>(
  store: TickStore<F>,
  by: SortBy<F>,
  dir: SortDir = 1,
  ids?: ArrayLike<number>,
  out?: Int32Array,
): Int32Array {
  const n = ids ? ids.length : store.size;
  const res = out && out.length === n ? out : new Int32Array(n);
  if (ids) for (let i = 0; i < n; i++) res[i] = ids[i]!;
  else for (let i = 0; i < n; i++) res[i] = i;

  if (keys.length < store.size) keys = new Float64Array(Math.max(store.size, keys.length * 2));
  if (typeof by === "function") {
    for (let i = 0; i < n; i++) keys[res[i]!] = by(res[i]!);
  } else {
    const f = store.field(by);
    const data = store.data;
    const stride = store.stride;
    for (let i = 0; i < n; i++) keys[res[i]!] = data[res[i]! * stride + f]!;
  }
  const k = keys;
  res.sort((a, b) => {
    const x = k[a]!;
    const y = k[b]!;
    if (x !== x) return y !== y ? a - b : 1;
    if (y !== y) return -1;
    return x === y ? a - b : (x - y) * dir;
  });
  return res;
}

export interface SortedViewOptions<F extends string> {
  by: SortBy<F>;
  dir?: SortDir;
  /** Restrict to these ids (default: every symbol in the store). */
  ids?: ArrayLike<number>;
  /** Re-sort at most every N ms while data changes. 0 = never auto re-sort. Default 1000. */
  interval?: number;
  /** Called with the new order whenever it changes. */
  onChange?: (order: Int32Array) => void;
}

/** A live sorted list of ids over a TickStore. */
export class SortedView<F extends string = string> {
  order: Int32Array;
  by: SortBy<F>;
  dir: SortDir;
  private readonly store: TickStore<F>;
  private readonly ids?: ArrayLike<number>;
  onChange?: (order: Int32Array) => void;
  private interval: number;
  private dirty = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly off: () => void;

  constructor(store: TickStore<F>, opts: SortedViewOptions<F>) {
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
  sort(by: SortBy<F>, dir: SortDir = this.dir): Int32Array {
    this.by = by;
    this.dir = dir;
    return this.refresh(true);
  }

  /** Change how often live re-sorting runs (0 disables). */
  setInterval(ms: number): void {
    this.interval = ms;
    clearInterval(this.timer);
    this.timer = ms > 0 ? setInterval(() => { if (this.dirty) this.refresh(); }, ms) : undefined;
  }

  /** Re-sort now. Notifies only if the order changed (or `force`). */
  refresh(force = false): Int32Array {
    this.dirty = false;
    const prev = this.order;
    const next = sortIds(this.store, this.by, this.dir, this.ids);
    let changed = force || next.length !== prev.length;
    for (let i = 0; !changed && i < next.length; i++) if (next[i] !== prev[i]) changed = true;
    if (changed) {
      this.order = next;
      this.onChange?.(next);
    }
    return this.order;
  }

  destroy(): void {
    clearInterval(this.timer);
    this.off();
  }
}
