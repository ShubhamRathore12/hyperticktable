/**
 * Direct DOM binding: the fastest way to render ticking numbers in ANY framework.
 * The framework renders the cell once; hypertick patches a Text node in place.
 * No virtual DOM, no diffing, no component re-render per tick.
 */
import type { SymbolRef, TickStore } from "./store.ts";

export type Format = (v: number) => string;

export interface BindOptions {
  format?: Format;
  /**
   * Flash on change: sets `data-tick="up" | "down"` on the element, cleared after
   * `flash` ms (default 400). Style it with CSS. `false` disables.
   */
  flash?: boolean | number;
  /** Keep `data-sign="pos" | "neg" | "zero"` in sync with the value's sign (for P&L / % change). */
  sign?: boolean;
}

// ---- shared flash reaper: one timer for all cells, not one per tick ----------
const flashing = new Map<HTMLElement, number>();
let reaper: ReturnType<typeof setTimeout> | undefined;
function reap() {
  reaper = undefined;
  const now = performance.now();
  for (const [el, until] of flashing) {
    if (until <= now) {
      el.removeAttribute("data-tick");
      flashing.delete(el);
    }
  }
  if (flashing.size) reaper = setTimeout(reap, 100);
}
/** Flash an element up/down for `ms` (shared timer; safe to call at high frequency). */
export function flash(el: HTMLElement, dir: number, ms = 400): void {
  flashEl(el, dir, ms);
}
function flashEl(el: HTMLElement, dir: number, ms: number) {
  el.setAttribute("data-tick", dir > 0 ? "up" : "down");
  flashing.set(el, performance.now() + ms);
  if (!reaper) reaper = setTimeout(reap, ms);
}

/** Bind one store cell to an element's text. Returns an unbind function. */
export function bindTick<F extends string>(
  el: HTMLElement,
  store: TickStore<F>,
  symbol: SymbolRef,
  field: F | number,
  opts: BindOptions = {},
): () => void {
  const id = store.id(symbol);
  const f = store.field(field);
  const fmt = opts.format ?? String;
  const flashMs = opts.flash === false ? 0 : opts.flash === true || opts.flash === undefined ? 400 : opts.flash;

  // Own a single Text node; re-acquire if a framework replaced the children.
  const acquire = (): Text => {
    const c = el.firstChild;
    if (c && c.nodeType === 3 && el.childNodes.length === 1) return c as Text;
    const t = document.createTextNode("");
    el.replaceChildren(t);
    return t;
  };
  let text = acquire();
  let last = NaN;
  let sign = "";
  const setSign = (v: number) => {
    const next = v > 0 ? "pos" : v < 0 ? "neg" : "zero";
    if (next !== sign) el.setAttribute("data-sign", (sign = next));
  };
  const render = () => {
    const i = id * store.stride + f;
    const v = store.data[i]!;
    if (text.parentNode !== el) text = acquire();
    else if (v === last || (v !== v && last !== last)) return;
    last = v;
    const s = v !== v ? "" : fmt(v);
    if (text.data !== s) text.data = s;
    if (opts.sign) setSign(v);
    if (flashMs) {
      const d = store.dir[i]!;
      if (d) flashEl(el, d, flashMs);
    }
  };
  // initial paint without flash
  const v0 = store.data[id * store.stride + f]!;
  last = v0;
  text.data = v0 !== v0 ? "" : fmt(v0);
  if (opts.sign && v0 === v0) setSign(v0);

  const off = store.subscribe(id, render);
  return () => {
    off();
    flashing.delete(el);
  };
}

/**
 * Bind every element under `root` that has `data-symbol` and `data-field`
 * attributes. Great for server-rendered (Next.js RSC / static) tables.
 */
export function bindAll<F extends string>(
  root: ParentNode,
  store: TickStore<F>,
  formats: Partial<Record<F, Format>> = {},
  opts: Omit<BindOptions, "format"> = {},
): () => void {
  const offs: Array<() => void> = [];
  root.querySelectorAll<HTMLElement>("[data-symbol][data-field]").forEach((el) => {
    const field = el.dataset.field as F;
    offs.push(bindTick(el, store, el.dataset.symbol!, field, { ...opts, format: formats[field], sign: opts.sign ?? el.hasAttribute("data-sign") }));
  });
  return () => offs.forEach((o) => o());
}

// ---- fast formatters (Intl.NumberFormat per call is slow; these are cached) --

const fixedCache = new Map<number, Format>();
/** Fixed decimals, e.g. fixed(2)(1234.5) => "1234.50". */
export function fixed(decimals: number): Format {
  let f = fixedCache.get(decimals);
  if (!f) {
    f = (v) => v.toFixed(decimals);
    fixedCache.set(decimals, f);
  }
  return f;
}

/** Grouped number with cached Intl formatter, e.g. "1,234,567.89". */
export function grouped(decimals = 2, locale?: string): Format {
  const nf = new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return (v) => nf.format(v);
}

/** Compact volume, e.g. 1.2K / 3.4M / 5.6B. */
export const compact: Format = (v) => {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (v / 1e3).toFixed(1) + "K";
  return v.toFixed(0);
};

/** Signed percent, e.g. "+1.23%". */
export const percent: Format = (v) => (v > 0 ? "+" : "") + v.toFixed(2) + "%";

/** Recommended flash CSS; inject once with `injectTickStyles()` or copy it. */
export const tickCss = `
[data-tick="up"]{color:#16a34a;transition:none}
[data-tick="down"]{color:#dc2626;transition:none}
[data-symbol]{transition:color .4s ease-out;font-variant-numeric:tabular-nums}
`;

export function injectTickStyles(): void {
  if (typeof document === "undefined" || document.getElementById("hypertick-css")) return;
  const s = document.createElement("style");
  s.id = "hypertick-css";
  s.textContent = tickCss;
  document.head.appendChild(s);
}

/**
 * Put `container`'s children in `order` (ids) using `nodes[id]`, moving only the
 * nodes that are out of place. Bound cells keep working; nothing is re-created.
 * Works for <tbody>/<tr> and plain <div> rows alike.
 */
export function reorderChildren(container: Node, nodes: ArrayLike<Node>, order: ArrayLike<number>): number {
  let cursor = container.firstChild;
  let moves = 0;
  for (let i = 0; i < order.length; i++) {
    const node = nodes[order[i]!]!;
    if (node === cursor) cursor = cursor.nextSibling;
    else {
      container.insertBefore(node, cursor);
      moves++;
    }
  }
  return moves;
}
