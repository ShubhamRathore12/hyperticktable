/** Deliver once per animation frame (default in browsers). Hidden tabs cost nothing. */
export const frame = (flush) => {
    if (typeof requestAnimationFrame === "function")
        requestAnimationFrame(() => flush());
    else
        setTimeout(flush, 16);
};
/** Deliver at the end of the current task (good for servers / tests). */
export const microtask = (flush) => queueMicrotask(flush);
/** Deliver immediately on every write. Slowest; useful for debugging. */
export const sync = (flush) => flush();
/** Never auto-deliver; caller invokes `flush()` (benchmarks, custom loops). */
export const manual = () => { };
/** Deliver at most every `ms` milliseconds (e.g. 100ms for a slow blotter). */
export const interval = (ms) => (flush) => {
    setTimeout(flush, ms);
};
export const defaultSchedule = typeof requestAnimationFrame === "function" ? frame : microtask;
function report(err) {
    if (typeof reportError === "function")
        reportError(err);
    else
        queueMicrotask(() => { throw err; });
}
/**
 * Coalescing notifier: any number of `notify()` calls between flushes produce a
 * single delivery to each subscriber.
 */
export class Notifier {
    subs = [];
    scheduled = false;
    schedule;
    run = () => this.flush();
    constructor(schedule = defaultSchedule) {
        this.schedule = schedule;
    }
    subscribe(fn) {
        this.subs = [...this.subs, fn];
        return () => {
            this.subs = this.subs.filter((s) => s !== fn);
        };
    }
    notify() {
        if (this.scheduled)
            return;
        this.scheduled = true;
        this.schedule(this.run);
    }
    flush() {
        this.scheduled = false;
        const subs = this.subs;
        for (let i = 0; i < subs.length; i++) {
            try {
                subs[i]();
            }
            catch (e) {
                report(e);
            }
        }
    }
}
export { report as reportListenerError };
