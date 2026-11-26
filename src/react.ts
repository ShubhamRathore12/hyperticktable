/**
 * React / Next.js adapter. Mark files that import this with "use client".
 *
 * Two levels of speed:
 *  1. Hooks (useTick, useQuote, useBook, ...) — React re-renders at most once
 *     per frame per symbol, only for components that read that symbol.
 *  2. <Tick/> — React renders ONCE; updates go straight to the DOM. Use this
 *     for price cells in watchlists/ladders: zero re-renders per tick.
 */
import { createElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { SymbolRef, TickStore } from "./store.ts";
import type { OrderBook, Level, Side } from "./orderbook.ts";
import type { CandleSeries } from "./series.ts";
import { bindTick, type BindOptions, type Format } from "./dom.ts";
import { SortedView, type SortBy, type SortDir } from "./sort.ts";
import { HyperGrid, type HyperGridOptions } from "./grid.ts";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Subscribe to one numeric field. Re-renders only when that value changes (max once/frame). */
export function useTick<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): number {
  const id = store.id(symbol);
  const f = store.field(field);
  const subscribe = useCallback((cb: () => void) => store.subscribe(id, cb), [store, id]);
  const get = () => store.data[id * store.stride + f]!;
  return useSyncExternalStore(subscribe, get, get);
}

/** All fields for a symbol as an object; stable identity between changes. */
export function useQuote<F extends string>(store: TickStore<F>, symbol: SymbolRef): Record<F, number> {
  const id = store.id(symbol);
  const subscribe = useCallback((cb: () => void) => store.subscribe(id, cb), [store, id]);
  const get = () => store.version(id);
  const version = useSyncExternalStore(subscribe, get, get);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => store.row(id), [store, id, version]);
}

/** Last change direction of a field (1 up, -1 down, 0). */
export function useDirection<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): number {
  const id = store.id(symbol);
  const f = store.field(field);
  const subscribe = useCallback((cb: () => void) => store.subscribe(id, cb), [store, id]);
  const get = () => store.dir[id * store.stride + f]!;
  return useSyncExternalStore(subscribe, get, get);
}

interface Versioned { version: number; subscribe(fn: () => void): () => void }

function useVersion(src: Versioned): number {
  const subscribe = useCallback((cb: () => void) => src.subscribe(cb), [src]);
  const get = () => src.version;
  return useSyncExternalStore(subscribe, get, get);
}

/** Top-N order book levels for both sides, refreshed at most once per frame. */
export function useBook(book: OrderBook, depth = 20): { bids: Level[]; asks: Level[]; spread: number; mid: number } {
  const v = useVersion(book);
  return useMemo(
    () => ({ bids: book.levels("bid", depth), asks: book.levels("ask", depth), spread: book.spread, mid: book.mid }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book, depth, v],
  );
}

/** Best price of a side. */
export function useBest(book: OrderBook, side: Side): number {
  useVersion(book);
  return side === "bid" || side === "buy" || side === 0 ? book.bestBid : book.bestAsk;
}

/** Re-render when the candle series changes; returns the series version. */
export function useCandles(series: CandleSeries): number {
  return useVersion(series);
}

export interface TickProps<F extends string> extends BindOptions {
  store: TickStore<F>;
  symbol: SymbolRef;
  field: F;
  format?: Format;
  as?: string;
  className?: string;
  style?: Record<string, string | number>;
}

/** A price cell that updates the DOM directly. The component itself never re-renders on ticks. */
export function Tick<F extends string>(props: TickProps<F>) {
  const { store, symbol, field, format, flash, as = "span", className, style } = props;
  const ref = useRef<HTMLElement>(null);
  const fmt = useRef(format);
  fmt.current = format;
  useIsoLayoutEffect(() => {
    if (!ref.current) return;
    return bindTick(ref.current, store, symbol, field, {
      flash,
      format: (v) => (fmt.current ? fmt.current(v) : String(v)),
    });
  }, [store, symbol, field, flash]);
  const v = store.get(symbol, field);
  return createElement(
    as,
    { ref, className, style, "data-symbol": String(symbol), "data-field": field, suppressHydrationWarning: true },
    v !== v ? "" : format ? format(v) : String(v),
  );
}

/**
 * Live sorted id list. The list component re-renders only when the ORDER changes
 * (at most every `interval` ms); the cells inside should be <Tick/>.
 */
export function useSorted<F extends string>(
  store: TickStore<F>,
  by: SortBy<F>,
  dir: SortDir = 1,
  interval = 1000,
  ids?: ArrayLike<number>,
): Int32Array {
  const view = useMemo(() => new SortedView(store, { by, dir, interval, ids }), [store, ids]);
  useEffect(() => () => view.destroy(), [view]);
  useEffect(() => { view.sort(by, dir); }, [view, by, dir]);
  useEffect(() => { view.setInterval(interval); }, [view, interval]);
  const subscribe = useCallback((cb: () => void) => {
    view.onChange = cb;
    return () => { view.onChange = undefined; };
  }, [view]);
  const get = () => view.order;
  return useSyncExternalStore(subscribe, get, get);
}

/**
 * <Grid/>: HyperGrid inside React. React renders one <div>; the grid owns everything
 * inside it, so ticks never trigger React renders. Use `onReady` to get the API.
 */
export function Grid<F extends string>(props: HyperGridOptions<F> & {
  className?: string;
  style?: Record<string, string | number>;
  onReady?: (grid: HyperGrid<F>) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  useIsoLayoutEffect(() => {
    if (!ref.current) return;
    const { className: _c, style: _s, onReady, ...opts } = latest.current;
    const g = new HyperGrid(ref.current, opts as HyperGridOptions<F>);
    onReady?.(g);
    return () => g.destroy();
  }, [props.store]);
  return createElement("div", { ref, className: props.className, style: props.style });
}
