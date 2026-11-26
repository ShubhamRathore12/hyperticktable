/**
 * A Schedule decides *when* pending updates are delivered to subscribers.
 * Writes are always instant (they hit typed arrays); only notification is deferred.
 */
export type Schedule = (flush: () => void) => void;

/** Deliver once per animation frame (default in browsers). Hidden tabs cost nothing. */
export const frame: Schedule = (flush) => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => flush());
  else setTimeout(flush, 16);
};

/** Deliver at the end of the current task (good for servers / tests). */
export const microtask: Schedule = (flush) => queueMicrotask(flush);

/** Deliver immediately on every write. Slowest; useful for debugging. */
export const sync: Schedule = (flush) => flush();

/** Never auto-deliver; caller invokes `flush()` (benchmarks, custom loops). */
export const manual: Schedule = () => {};

/** Deliver at most every `ms` milliseconds (e.g. 100ms for a slow blotter). */
export const interval =
  (ms: number): Schedule =>
  (flush) => {
    setTimeout(flush, ms);
  };

export const defaultSchedule: Schedule =
  typeof requestAnimationFrame === "function" ? frame : microtask;

function report(err: unknown): void {
  if (typeof reportError === "function") reportError(err);
  else queueMicrotask(() => { throw err; });
}

/**
 * Coalescing notifier: any number of `notify()` calls between flushes produce a
 * single delivery to each subscriber.
 */
export class Notifier {
  private subs: Array<() => void> = [];
  private scheduled = false;
  private readonly schedule: Schedule;
  private readonly run = (): void => this.flush();

  constructor(schedule: Schedule = defaultSchedule) {
    this.schedule = schedule;
  }

  subscribe(fn: () => void): () => void {
    this.subs = [...this.subs, fn];
    return () => {
      this.subs = this.subs.filter((s) => s !== fn);
    };
  }

  notify(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(this.run);
  }

  flush(): void {
    this.scheduled = false;
    const subs = this.subs;
    for (let i = 0; i < subs.length; i++) {
      try { subs[i]!(); } catch (e) { report(e); }
    }
  }
}

export { report as reportListenerError };
