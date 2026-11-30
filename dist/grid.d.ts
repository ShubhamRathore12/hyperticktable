/**
 * HyperGrid — a framework-agnostic, 100% <div>-based, virtualized live data grid.
 *
 * Only the visible rows exist in the DOM (row recycling), and live ticks patch
 * the text nodes of visible cells directly. 100k rows scroll as smoothly as 100.
 *
 * Features usually found in paid "enterprise" grids:
 *   pinned columns · resize · drag-reorder · show/hide (column chooser)
 *   multi-column sort · per-column number / set / text filters · quick search
 *   row grouping with aggregates (sum/avg/min/max/count) · collapsible groups
 *   pinned rows · row selection (click / shift / ctrl) · Excel-like range selection
 *   status bar aggregates · clipboard copy (TSV) · CSV & Excel export
 *   context menu · header menu · keyboard navigation · sparkline & bar cells
 *   save / restore layout · density · pause live updates · live re-sort
 */
import type { TickStore } from "./store.ts";
import { type Format } from "./dom.ts";
export type ColumnKind = "number" | "text" | "pill" | "bar" | "spark";
export type Agg = "sum" | "avg" | "min" | "max" | "count";
export interface GridColumn {
    key: string;
    header: string;
    /** Live numeric field in the TickStore. */
    field?: string;
    /** Derived numeric value. */
    value?: (id: number) => number;
    /** Static text value (also used for sort/filter/group). */
    text?: (id: number) => string;
    /** Custom cell renderer (called when a row is (re)assigned, not on ticks). */
    render?: (id: number, cell: HTMLElement) => void;
    format?: Format;
    kind?: ColumnKind;
    /** For kind "spark": series to draw. */
    spark?: (id: number) => ArrayLike<number> | null;
    /** For kind "bar": value that fills the bar 100%. */
    barMax?: () => number;
    width?: number;
    minWidth?: number;
    pinned?: boolean;
    hidden?: boolean;
    align?: "left" | "right" | "center";
    /** Flash on live change (default true for `field` columns). */
    flash?: boolean;
    agg?: Agg;
    sortable?: boolean;
    filterable?: boolean;
    groupable?: boolean;
    /** Extra CSS class on this column's cells and header. */
    className?: string;
}
export type ColumnFilter = {
    type: "number";
    op: ">" | "<" | ">=" | "<=" | "=" | "between";
    value: number;
    value2?: number;
} | {
    type: "set";
    values: string[];
} | {
    type: "text";
    contains: string;
};
export interface SortSpec {
    key: string;
    dir: 1 | -1;
}
export interface MenuItem {
    label?: string;
    hint?: string;
    action?: () => void;
    checked?: boolean;
    disabled?: boolean;
    separator?: boolean;
    /** Keep the menu open after clicking (checkbox lists). */
    keepOpen?: boolean;
}
export interface GridState {
    columns: Array<{
        key: string;
        width: number;
        hidden: boolean;
        pinned: boolean;
    }>;
    sort: SortSpec[];
    groupBy: string | null;
    filters: Record<string, ColumnFilter>;
    quick: string;
    rowHeight: number;
    pinnedRows: number[];
}
export interface HyperGridOptions<F extends string> {
    store: TickStore<F>;
    columns: GridColumn[];
    /** Row ids (default: every symbol in the store at creation). */
    ids?: ArrayLike<number>;
    rowHeight?: number;
    overscan?: number;
    /** Live re-sort / re-group / re-filter interval in ms (0 = only on user action). Default 1000. */
    refreshMs?: number;
    flashMs?: number;
    /** Text shown for the row in group rows / exports (defaults to store symbol). */
    rowLabel?: (id: number) => string;
    onRowActivate?: (id: number) => void;
    onSelectionChange?: (ids: number[]) => void;
    /** Customize the row context menu. */
    contextMenu?: (id: number, defaults: MenuItem[]) => MenuItem[];
    /** Fires whenever the displayed order changes (for companion views: cards, heatmap...). */
    onModelChange?: (ids: number[]) => void;
    /** Fires on any layout/sort/filter/group change (persist it with getState()). */
    onStateChange?: (state: GridState) => void;
}
export declare class HyperGrid<F extends string = string> {
    readonly root: HTMLElement;
    private readonly store;
    private readonly opts;
    private cols;
    private vcols;
    private totalWidth;
    private rowH;
    private readonly overscan;
    private refreshMs;
    private readonly flashMs;
    private baseIds;
    private items;
    private groups;
    private collapsed;
    private pinnedRows;
    private sort;
    private groupBy;
    private filters;
    private quick;
    private textRank;
    private selected;
    private anchorIndex;
    private focusIndex;
    private range;
    private dragging;
    private paused;
    private dataDirty;
    private rendering;
    private visibleRow;
    private pool;
    private readonly scroller;
    private readonly head;
    private readonly canvas;
    private readonly status;
    private menuEl;
    private timer;
    private readonly cleanups;
    constructor(root: HTMLElement, opts: HyperGridOptions<F>);
    setSort(sort: SortSpec[]): void;
    getSort(): SortSpec[];
    setFilter(key: string, f: ColumnFilter | null): void;
    getFilters(): Record<string, ColumnFilter>;
    clearFilters(): void;
    setQuickFilter(text: string): void;
    setGroupBy(key: string | null): void;
    getGroupBy(): string | null;
    toggleGroup(name: string): void;
    setAllGroupsCollapsed(collapsed: boolean): void;
    setColumnVisible(key: string, visible: boolean): void;
    setColumnPinned(key: string, pinned: boolean): void;
    setColumnWidth(key: string, w: number): void;
    moveColumn(key: string, beforeKey: string | null): void;
    getColumns(): ReadonlyArray<Readonly<GridColumn & {
        hidden: boolean;
        pinned: boolean;
        width: number;
    }>>;
    setRowHeight(h: number): void;
    pinRow(id: number, pinned: boolean): void;
    isRowPinned(id: number): boolean;
    select(ids: number[]): void;
    getSelected(): number[];
    /** Ids in display order (groups excluded, collapsed groups excluded). */
    getDisplayIds(): number[];
    /** Ids that pass the current filters (including rows inside collapsed groups). */
    getFilteredIds(): number[];
    setPaused(p: boolean): void;
    isPaused(): boolean;
    setRefreshMs(ms: number): void;
    /** Rebuild order/groups/filters now. */
    refresh(): void;
    /** Redraw sparkline cells of visible rows (call when series data changes). */
    redrawSparks(): void;
    scrollToId(id: number): void;
    getState(): GridState;
    setState(s: Partial<GridState>): void;
    /** Rows as formatted strings (header first). Defaults to selection, else all filtered rows. */
    toRows(ids?: number[], raw?: boolean): string[][];
    toCSV(ids?: number[]): string;
    /** Excel 2003 XML spreadsheet (opens in Excel / Numbers / Sheets with typed numbers). */
    toExcelXML(ids?: number[], sheet?: string): string;
    exportCSV(filename?: string, ids?: number[]): void;
    /** Real .xlsx workbook: typed numbers in each column's display format, frozen header, auto-filter. */
    toXLSX(ids?: number[], sheet?: string): Uint8Array;
    exportExcel(filename?: string, ids?: number[]): void;
    /** Copy the cell range, else selected rows, as TSV. */
    copy(): Promise<string>;
    /** Open the column chooser menu at an element. */
    openColumnChooser(anchor: HTMLElement): void;
    destroy(): void;
    private col;
    private changed;
    private num;
    /** Alphabetical rank of text columns so they sort as numbers (recomputed per rebuild: text may be live). */
    private rank;
    private cellString;
    private layout;
    private relayout;
    private buildHeader;
    private paintHeader;
    private filterIds;
    private sortIds;
    private rebuild;
    private onTicks;
    private scheduleRender;
    private renderVisible;
    private makeRow;
    private assign;
    private fillRow;
    private fillGroup;
    private paintRowState;
    private drawSpark;
    private paintStatus;
    private bindEvents;
    private ensureVisible;
    private selectRange;
    private normRange;
    private orderedSelection;
    private exportIds;
    private emitSelection;
    private autosize;
    private headerMenu;
    private columnChooserItems;
    private rowMenu;
    private openFilter;
    /** Generic floating menu (also used by apps for their own menus). */
    openMenu(x: number, y: number, items: MenuItem[]): void;
    private showFloating;
    closeMenu(): void;
    private toast;
}
/** Trigger a file download in the browser. */
export declare function download(filename: string, content: string, mime: string): void;
/**
 * Default theme. Override any --hg-* variable on an ancestor to restyle.
 */
export declare const gridCss = "\n.hg{--hg-bg:#0e1218;--hg-bg2:#131821;--hg-head:#0e1218;--hg-line:#1d2430;--hg-line2:#151b24;--hg-fg:#e6ebf2;--hg-fg2:#a3adbd;--hg-muted:#677285;\n--hg-accent:#6d8cff;--hg-up:#22c55e;--hg-down:#f43f5e;--hg-up-bg:rgba(34,197,94,.14);--hg-down-bg:rgba(244,63,94,.14);--hg-up-flash:rgba(34,197,94,.10);--hg-down-flash:rgba(244,63,94,.10);\n--hg-sel:rgba(109,140,255,.14);--hg-range:rgba(109,140,255,.18);--hg-mono:\"JetBrains Mono\",ui-monospace,SFMono-Regular,Menlo,monospace;\nposition:relative;display:flex;flex-direction:column;min-height:0;background:var(--hg-bg);color:var(--hg-fg);font-size:13.5px}\n.hg-scroll{position:relative;flex:1;min-height:0;overflow:auto;outline:none;overscroll-behavior:contain}\n.hg-head{position:sticky;top:0;z-index:3;display:flex;background:var(--hg-head);border-bottom:1px solid var(--hg-line);min-width:100%}\n.hg-hcell{position:relative;flex:none;display:flex;align-items:center;gap:6px;height:40px;padding:0 10px 0 16px;color:var(--hg-muted);font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;cursor:pointer;user-select:none;background:var(--hg-head);white-space:nowrap}\n.hg-hcell:hover{color:var(--hg-fg)}.hg-hcell.hg-right{justify-content:flex-end}\n.hg-hcell.hg-right .hg-hlabel{order:2}.hg-hcell.hg-right .hg-filter-dot{order:1}.hg-hcell.hg-right .hg-sort{order:3}.hg-hcell.hg-right .hg-hmenu{right:auto;left:4px}\n.hg-hlabel{overflow:hidden;text-overflow:ellipsis}\n.hg-hcell[aria-sort]{color:var(--hg-accent)}.hg-sort{font-size:11px;min-width:8px}\n.hg-filter-dot{display:none;width:6px;height:6px;border-radius:50%;background:var(--hg-accent)}.hg-filtered .hg-filter-dot{display:inline-block}\n.hg-hmenu{position:absolute;right:8px;top:50%;transform:translateY(-50%);z-index:2;border:0;background:var(--hg-head);color:inherit;font-size:15px;line-height:1;padding:3px 5px;border-radius:5px;cursor:pointer;opacity:0;transition:opacity .15s}\n.hg-hcell:hover .hg-hmenu{opacity:.8}.hg-hmenu:hover{background:var(--hg-bg2);opacity:1}\n.hg-resize{position:absolute;right:0;top:8px;bottom:8px;width:7px;cursor:col-resize;border-right:2px solid transparent}\n.hg-resize:hover{border-right-color:var(--hg-accent)}\n.hg-dragging{opacity:.4}.hg-dropbefore{box-shadow:inset 2px 0 0 var(--hg-accent)}\n.hg-canvas{position:relative;min-width:100%;user-select:none;-webkit-user-select:none}\n.hg-row{position:absolute;left:0;top:0;display:flex;height:var(--hg-row-h);border-bottom:1px solid var(--hg-line2);background:var(--hg-bg);contain:layout style}\n.hg-row:hover,.hg-row:hover .hg-pin{background:var(--hg-bg2)}\n.hg-cell{position:relative;flex:none;display:flex;align-items:center;padding:0 16px;overflow:hidden;white-space:nowrap;transition:color .45s ease-out,background-color .45s ease-out}\n.hg-cell.hg-right{justify-content:flex-end}.hg-cell.hg-center{justify-content:center}\n.hg-num{font-family:var(--hg-mono);font-variant-numeric:tabular-nums}\n.hg-pin{position:sticky;z-index:1;background:var(--hg-bg)}.hg-hcell.hg-pin{z-index:4}\n.hg-pin-last{box-shadow:6px 0 8px -6px rgba(0,0,0,.45);border-right:1px solid var(--hg-line)}\n.hg-cell[data-tick]{transition:none}\n.hg-cell[data-tick=\"up\"]{color:var(--hg-up);background-color:var(--hg-up-flash)}\n.hg-cell[data-tick=\"down\"]{color:var(--hg-down);background-color:var(--hg-down-flash)}\n.hg-v{position:relative;z-index:1;overflow:hidden;text-overflow:ellipsis}\n.hg-pill{display:inline-block;min-width:78px;padding:3px 9px;border-radius:7px;text-align:right;font-weight:600;font-size:12.5px;background:var(--hg-line2);color:var(--hg-fg2)}\n.hg-pill[data-sign=pos]{background:var(--hg-up-bg);color:var(--hg-up)}.hg-pill[data-sign=neg]{background:var(--hg-down-bg);color:var(--hg-down)}\n.hg-bar{position:absolute;right:8px;left:8px;top:22%;bottom:22%;border-radius:5px;background:linear-gradient(90deg,transparent,rgba(109,140,255,.22));transform-origin:right;transform:scaleX(0);transition:transform .3s ease-out}\n.hg-row.hg-selected,.hg-row.hg-selected .hg-pin{background:var(--hg-sel)}\n.hg-row.hg-focus{box-shadow:inset 2px 0 0 var(--hg-accent)}\n.hg-row.hg-pinned-row{background:color-mix(in srgb,var(--hg-accent) 6%,var(--hg-bg))}\n.hg-row.hg-pinned-row .hg-cell:first-child::before{content:\"\";position:absolute;left:5px;top:50%;width:5px;height:5px;margin-top:-2.5px;border-radius:50%;background:var(--hg-accent)}\n.hg-cell.hg-inrange{background:var(--hg-range)!important;box-shadow:inset 0 0 0 .5px rgba(109,140,255,.35)}\n.hg-row.hg-group,.hg-row.hg-group .hg-pin{background:var(--hg-bg2);cursor:pointer;font-weight:600}\n.hg-glabel{display:flex;align-items:center;gap:8px;font-family:inherit}.hg-caret{color:var(--hg-muted);width:10px}\n.hg-gcount{font-size:11px;font-weight:600;color:var(--hg-muted);background:var(--hg-line2);padding:1px 7px;border-radius:999px}\n.hg-spark{display:block}\n.hg-status{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:9px 16px;border-top:1px solid var(--hg-line);color:var(--hg-muted);font-size:12px}\n.hg-status b{color:var(--hg-fg2);font-weight:600}.hg-paused{color:#f59e0b;font-weight:600}\n.hg-menu{min-width:200px;padding:5px;border-radius:11px;background:var(--hg-bg2);border:1px solid var(--hg-line);box-shadow:0 18px 40px -12px rgba(0,0,0,.55);font-size:13px;color:var(--hg-fg)}\n.hg-floating{position:fixed;z-index:1000}\n.hg-mi{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:0;border-radius:7px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}\n.hg-mi:hover:not(:disabled){background:var(--hg-line)}.hg-mi:disabled{opacity:.4;cursor:default}\n.hg-check{width:14px;color:var(--hg-accent);font-size:12px}.hg-ml{flex:1}.hg-mh{color:var(--hg-muted);font-size:11.5px}\n.hg-sep{height:1px;margin:5px 4px;background:var(--hg-line)}\n.hg-filterbox{display:flex;flex-direction:column;gap:8px;padding:12px;width:250px}\n.hg-ftitle{font-weight:600;font-size:12.5px}\n.hg-in{height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--hg-line);background:var(--hg-bg);color:var(--hg-fg);font:inherit;outline:none}\n.hg-in:focus{border-color:var(--hg-accent)}\n.hg-flist{max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:2px}\n.hg-flist label{display:flex;gap:8px;align-items:center;padding:4px 4px;border-radius:6px;cursor:pointer}.hg-flist label:hover{background:var(--hg-line2)}\n.hg-factions{display:flex;gap:6px;align-items:center}.hg-factions span{flex:1}\n.hg-factions button{height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--hg-line);background:var(--hg-bg);color:var(--hg-fg2);font:inherit;font-size:12.5px;cursor:pointer}\n.hg-factions .hg-primary{background:var(--hg-accent);border-color:var(--hg-accent);color:#fff}\n.hg-toast{position:absolute;left:50%;bottom:48px;transform:translateX(-50%);padding:8px 14px;border-radius:9px;background:var(--hg-fg);color:var(--hg-bg);font-size:12.5px;font-weight:600;z-index:20;animation:hg-in .2s ease-out}\n@keyframes hg-in{from{opacity:0;transform:translate(-50%,6px)}}\n";
export declare function injectGridStyles(): void;
export declare function createGrid<F extends string>(root: HTMLElement, opts: HyperGridOptions<F>): HyperGrid<F>;
