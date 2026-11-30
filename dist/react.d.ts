import type { SymbolRef, TickStore } from "./store.ts";
import type { OrderBook, Level, Side } from "./orderbook.ts";
import type { CandleSeries } from "./series.ts";
import { type BindOptions, type Format } from "./dom.ts";
import { type SortBy, type SortDir } from "./sort.ts";
import { HyperGrid, type HyperGridOptions } from "./grid.ts";
/** Subscribe to one numeric field. Re-renders only when that value changes (max once/frame). */
export declare function useTick<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): number;
/** All fields for a symbol as an object; stable identity between changes. */
export declare function useQuote<F extends string>(store: TickStore<F>, symbol: SymbolRef): Record<F, number>;
/** Last change direction of a field (1 up, -1 down, 0). */
export declare function useDirection<F extends string>(store: TickStore<F>, symbol: SymbolRef, field: F): number;
/** Top-N order book levels for both sides, refreshed at most once per frame. */
export declare function useBook(book: OrderBook, depth?: number): {
    bids: Level[];
    asks: Level[];
    spread: number;
    mid: number;
};
/** Best price of a side. */
export declare function useBest(book: OrderBook, side: Side): number;
/** Re-render when the candle series changes; returns the series version. */
export declare function useCandles(series: CandleSeries): number;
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
export declare function Tick<F extends string>(props: TickProps<F>): import("react").ReactElement<{
    ref: import("react").RefObject<HTMLElement | null>;
    className: string | undefined;
    style: Record<string, string | number> | undefined;
    "data-symbol": string;
    "data-field": F;
    suppressHydrationWarning: boolean;
}, string | import("react").JSXElementConstructor<any>>;
/**
 * Live sorted id list. The list component re-renders only when the ORDER changes
 * (at most every `interval` ms); the cells inside should be <Tick/>.
 */
export declare function useSorted<F extends string>(store: TickStore<F>, by: SortBy<F>, dir?: SortDir, interval?: number, ids?: ArrayLike<number>): Int32Array;
/**
 * <Grid/>: HyperGrid inside React. React renders one <div>; the grid owns everything
 * inside it, so ticks never trigger React renders. Use `onReady` to get the API.
 */
export declare function Grid<F extends string>(props: HyperGridOptions<F> & {
    className?: string;
    style?: Record<string, string | number>;
    onReady?: (grid: HyperGrid<F>) => void;
}): import("react").DetailedReactHTMLElement<{
    ref: import("react").RefObject<HTMLDivElement | null>;
    className: string | undefined;
    style: Record<string, string | number> | undefined;
}, HTMLDivElement>;
