/**
 * A Schedule decides *when* pending updates are delivered to subscribers.
 * Writes are always instant (they hit typed arrays); only notification is deferred.
 */
export type Schedule = (flush: () => void) => void;
/** Deliver once per animation frame (default in browsers). Hidden tabs cost nothing. */
export declare const frame: Schedule;
/** Deliver at the end of the current task (good for servers / tests). */
export declare const microtask: Schedule;
/** Deliver immediately on every write. Slowest; useful for debugging. */
export declare const sync: Schedule;
/** Never auto-deliver; caller invokes `flush()` (benchmarks, custom loops). */
export declare const manual: Schedule;
/** Deliver at most every `ms` milliseconds (e.g. 100ms for a slow blotter). */
export declare const interval: (ms: number) => Schedule;
/**
 * User-paced delivery: at most once every `ms`, painted on an animation frame.
 * `every(0)` (or anything ≤ 16) is the same as `frame` — real-time.
 */
export declare const every: (ms: number) => Schedule;
export declare const defaultSchedule: Schedule;
declare function report(err: unknown): void;
/**
 * Coalescing notifier: any number of `notify()` calls between flushes produce a
 * single delivery to each subscriber.
 */
export declare class Notifier {
    private subs;
    private scheduled;
    private schedule;
    private gen;
    constructor(schedule?: Schedule);
    subscribe(fn: () => void): () => void;
    notify(): void;
    /** Change the delivery pace at runtime; a pending delivery moves to the new schedule. */
    setSchedule(schedule: Schedule): void;
    private request;
    flush(): void;
}
export { report as reportListenerError };
