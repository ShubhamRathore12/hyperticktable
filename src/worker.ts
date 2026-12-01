/**
 * Move socket I/O + JSON parsing off the main thread.
 *
 * Worker side:  runFeedWorker({ fields, connect(emit) { ... } })
 * Main side:    attachWorker(worker, store)
 *
 * The worker coalesces ticks (latest value per symbol/field) and ships them to
 * the main thread as one transferable Float64Array per flush: zero-copy, no
 * structured-clone of objects, no main-thread JSON.parse.
 */
import type { TickStore } from "./store.ts";

interface FeedMessage {
  /** Symbol names first seen since the last message, in id order. */
  names: string[];
  /** Packed rows: [workerId, v0, v1, ... v(stride-1)] repeated; NaN = unchanged. */
  buf: Float64Array;
}

export type Emit<F extends string> = (symbol: string, values: Partial<Record<F, number>>) => void;

export interface FeedWorkerOptions<F extends string> {
  fields: readonly F[];
  /** Start your data source; call `emit` for each tick. Return a cleanup fn. */
  connect: (emit: Emit<F>) => void | (() => void);
  /** How often to ship batches to the main thread. Default 16ms. */
  flushMs?: number;
}

/** Run inside a Web Worker (or worker_threads with a `postMessage`-compatible scope). */
/** Stop function returned by runFeedWorker; `setFlushMs` changes the batch rate live. */
export type FeedWorkerHandle = (() => void) & { setFlushMs(ms: number): void };

export function runFeedWorker<F extends string>(opts: FeedWorkerOptions<F>): FeedWorkerHandle {
  const stride = opts.fields.length;
  const fieldIdx = new Map<string, number>(opts.fields.map((f, i) => [f, i]));
  const ids = new Map<string, number>();
  let newNames: string[] = [];
  let cap = 256;
  let pending = new Float64Array(cap * stride).fill(NaN);
  let dirty = new Uint8Array(cap);
  let dirtyList = new Int32Array(cap);
  let dirtyCount = 0;

  const scope = globalThis as unknown as { postMessage(msg: unknown, transfer: Transferable[]): void };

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

  const emit: Emit<F> = (symbol, values) => {
    let id = ids.get(symbol);
    if (id === undefined) {
      id = ids.size;
      ids.set(symbol, id);
      newNames.push(symbol);
      if (id >= cap) grow();
    }
    const base = id * stride;
    for (const k in values) {
      const f = fieldIdx.get(k);
      const v = values[k as F];
      if (f !== undefined && v !== undefined) pending[base + f] = v;
    }
    if (!dirty[id]) {
      dirty[id] = 1;
      dirtyList[dirtyCount++] = id;
    }
  };

  const flush = () => {
    if (dirtyCount === 0 && newNames.length === 0) return;
    const rowLen = stride + 1;
    const buf = new Float64Array(dirtyCount * rowLen);
    for (let i = 0; i < dirtyCount; i++) {
      const id = dirtyList[i]!;
      const base = id * stride;
      buf[i * rowLen] = id;
      for (let f = 0; f < stride; f++) {
        buf[i * rowLen + 1 + f] = pending[base + f]!;
        pending[base + f] = NaN;
      }
      dirty[id] = 0;
    }
    dirtyCount = 0;
    const msg: FeedMessage = { names: newNames, buf };
    newNames = [];
    scope.postMessage(msg, [buf.buffer]);
  };

  let timer = setInterval(flush, opts.flushMs ?? 16);
  const cleanup = opts.connect(emit);
  const stop = () => {
    clearInterval(timer);
    if (cleanup) cleanup();
  };
  return Object.assign(stop, {
    setFlushMs(ms: number) {
      clearInterval(timer);
      timer = setInterval(flush, Math.max(4, ms));
    },
  });
}

interface WorkerLike {
  addEventListener(type: "message", fn: (ev: MessageEvent) => void): void;
  removeEventListener(type: "message", fn: (ev: MessageEvent) => void): void;
}

/** Main thread: pipe a feed worker into a TickStore. Fields must match in order. */
export function attachWorker(worker: WorkerLike, store: TickStore<string>): () => void {
  const map: number[] = []; // worker id -> store id
  const rowLen = store.stride + 1;
  const onMessage = (ev: MessageEvent) => {
    const msg = ev.data as FeedMessage;
    if (!msg || !(msg.buf instanceof Float64Array)) return;
    for (let i = 0; i < msg.names.length; i++) map.push(store.id(msg.names[i]!));
    const buf = msg.buf;
    for (let o = 0; o < buf.length; o += rowLen) store.setPacked(map[buf[o]!]!, buf, o + 1);
  };
  worker.addEventListener("message", onMessage);
  return () => worker.removeEventListener("message", onMessage);
}
