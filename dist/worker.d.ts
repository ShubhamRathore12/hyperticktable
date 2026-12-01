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
export type FeedWorkerHandle = (() => void) & {
    setFlushMs(ms: number): void;
};
export declare function runFeedWorker<F extends string>(opts: FeedWorkerOptions<F>): FeedWorkerHandle;
interface WorkerLike {
    addEventListener(type: "message", fn: (ev: MessageEvent) => void): void;
    removeEventListener(type: "message", fn: (ev: MessageEvent) => void): void;
}
/** Main thread: pipe a feed worker into a TickStore. Fields must match in order. */
export declare function attachWorker(worker: WorkerLike, store: TickStore<string>): () => void;
export {};
