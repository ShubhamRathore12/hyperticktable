# hypertick

Zero-dependency, framework-agnostic real-time engine for **trading UIs**.
Works with React, Next.js, Preact, Vue, Svelte, Solid, Angular, or plain JS. Runs in browsers, Web Workers, Node, Bun, and Deno.

```
npm run build   # compile to dist/
npm test        # 22 tests
npm run bench   # ingest benchmark  (node bench/throughput.ts [symbols])
npm run demo    # http://localhost:5190/examples/dom-grid/  (markets terminal; set ANTHROPIC_API_KEY for AI)
```

## Why trading UIs are slow

Most trading UIs handle every WebSocket message like this: `JSON.parse` → `setState({...quote})` → React re-renders → VDOM diff.
At 50k+ ticks/s that means millions of object allocations, garbage-collection pauses, and React renders that pile up faster than 60 fps can show them.

hypertick removes each of those costs:

| Problem | hypertick |
|---|---|
| Object per tick → GC pauses | Values written into one `Float64Array`; nothing is allocated on the hot path |
| Re-render per tick | **Coalescing**: any number of ticks per symbol between frames produce **one** notification |
| Whole tree re-renders | Per-symbol subscriptions: only components reading `AAPL` wake up |
| VDOM diff for a number change | `<Tick/>` / `bindTick` patch a single `Text` node directly |
| Parsing on the UI thread | `runFeedWorker` parses in a Web Worker and ships zero-copy transferable buffers |
| Order book `sort()` per update | Sorted typed arrays + binary search + `copyWithin` |
| Background tab backlog | Latest-value semantics: a hidden tab costs nothing and catches up in one frame |

### Benchmark (Node 24, M-series Mac; 2M ticks at 200k ticks/s, simulated 60 fps)

```
symbols   naive emitter          hypertick               UI updates
2,000     14M ticks/s, 2.0M      48M ticks/s, 974K       2.1x fewer
200       ~14M ticks/s, 2.0M     65M ticks/s, 120K       16.6x fewer
```
That is 3.4x faster ingest. The gap in UI updates widens as ticks concentrate on fewer symbols, which is what real markets look like.
Each update you avoid is a React render you don't pay for.

## Core

```ts
import { TickStore, OrderBook, CandleSeries, createSocket } from "hypertick";

const quotes = new TickStore({ fields: ["bid", "ask", "last", "volume"] });
quotes.update("AAPL", { bid: 189.1, ask: 189.12 });   // instant write, notification deferred
quotes.set("AAPL", "last", 189.11);
quotes.get("AAPL", "last");          // 189.11
quotes.direction("AAPL", "last");    // 1 | -1 | 0
quotes.subscribe("AAPL", () => {});  // ≤ 1 call per frame
quotes.subscribeBatch((ids, n) => {});  // all changed symbols per frame (grids, canvas, WebGL)

const book = new OrderBook({ maxDepth: 100 });
book.apply("bid", 189.1, 500);  // size 0 deletes the level
book.levels("ask", 20);         // [{ price, size, total }] (pass `out` to reuse arrays)

const candles = new CandleSeries({ interval: 60_000 });
candles.addTrade(Date.now(), 189.11, 100);

createSocket({ url, onOpen: send => send(sub), onMessage: data => {/* write to store */} }); // auto-reconnect with backoff
```

**Schedules** control when subscribers are notified: `frame` (default in browsers), `microtask` (default in Node), `interval(ms)`, `sync`, `manual`.

**User-controlled update speed.** Change the pace at runtime, for example from a settings dropdown.
Ticks are never dropped or delayed in the store; each view just shows the latest value at the chosen pace:

```ts
import { every } from "hypertick";
quotes.setSchedule(every(500)); // repaint at most every 500 ms (fixed cadence)
quotes.setSchedule(every(0));   // back to live (every animation frame)
book.setSchedule(every(500));   // OrderBook / CandleSeries support it too
```
In the demo, **Update** in the toolbar offers Live / 100ms / 250ms / 500ms / 1s / 2s / Custom (any value in ms), and your choice is saved.
You can also say "update every 2 seconds" in the command bar.

## Adapters

| Import | API |
|---|---|
| `hypertick/react` | `useTick`, `useQuote`, `useDirection`, `useBook`, `useBest`, `useCandles`, `<Tick/>` |
| `hypertick/preact` | `useTick`, `useQuote`, `useBook` |
| `hypertick/vue` | `useTick`, `useQuote`, `useBook` (shallow refs) |
| `hypertick/svelte` | `tick`, `quote`, `book`: standard readable-store contract (`$price`); also usable from Solid/Angular |
| `hypertick/dom` | `bindTick`, `bindAll`, `fixed`, `grouped`, `compact`, `percent`, `injectTickStyles` |
| `hypertick/worker` | `runFeedWorker` (inside the worker), `attachWorker` (main thread) |

## Sorting live data

```ts
import { SortedView, sortIds } from "hypertick";
import { reorderChildren } from "hypertick/dom";

// Live "top movers": re-sorts at most every 500ms, only notifies if the order changed.
const view = new SortedView(quotes, { by: "chg", dir: -1, interval: 500,
  onChange: (order) => reorderChildren(tbody, rowNodes, order) });   // moves only out-of-place rows
view.sort("volume", -1);                 // header click
view.sort((id) => alphaRank[id], 1);     // custom numeric key (e.g. alphabetical rank)
view.setInterval(0);                     // freeze order (sort only on click)
```
- `sortIds` sorts typed-array keys, not objects: **10,000 symbols in ~1.6 ms**. NaN values sort last.
- `reorderChildren` moves existing DOM nodes. Bound cells keep updating, and nothing is re-created.
- React: `const order = useSorted(quotes, "chg", -1, 500)`. The list re-renders only when the order changes; cells stay `<Tick/>`.

## Table or divs

The bindings only look at `data-symbol` / `data-field`, so `<table>` rows and `<div>` rows are equally fast.
For div rows, add `content-visibility: auto; contain-intrinsic-size: auto 55px;` so the browser skips layout and paint for off-screen rows.
Use CSS grid with a shared `grid-template-columns` for the columns. The demo switches between both live (`?view=divs`).

## HyperGrid: a virtualized div grid with "enterprise" features

`hypertick/grid` is a framework-agnostic data grid built entirely from `<div>`s (no `<table>`).
Only visible rows exist in the DOM; they are recycled while you scroll, and live ticks patch their text nodes directly.

```ts
import { HyperGrid } from "hypertick/grid";
const grid = new HyperGrid(el, {
  store: quotes,
  columns: [
    { key: "symbol", header: "Symbol", text: id => names[id], pinned: true },
    { key: "last", header: "Last", field: "last", format: fixed(2) },
    { key: "chg", header: "Chg %", field: "chg", kind: "pill", format: percent, agg: "avg" },
    { key: "volume", header: "Volume", field: "volume", kind: "bar", barMax: () => maxVol, agg: "sum" },
    { key: "trend", header: "Trend", kind: "spark", spark: id => history(id) },
  ],
});
```

| Feature (usually in paid grids) | API / gesture |
|---|---|
| Pinned columns, resize, drag-reorder, show/hide | header menu ⋮, drag the edge, drag the header, `openColumnChooser()` |
| Multi-column sort | click; Shift+click; `setSort([...])` |
| Set / number / text filters, quick search | header menu → Filter…; `setFilter()`, `setQuickFilter()` |
| Row grouping with aggregates, collapsible groups | `setGroupBy("sector")`, `agg: "sum" \| "avg" \| "min" \| "max" \| "count"` |
| Pinned rows | Space, right-click menu, `pinRow(id)` |
| Row selection and Excel-like range selection | click / Shift / ⌘; drag across cells. The status bar shows Count/Sum/Avg/Min/Max |
| Clipboard, CSV, Excel export | ⌘C, `copy()`, `exportCSV()`, `exportExcel()` (real .xlsx, typed numbers) |
| Context menu, keyboard navigation | right-click; arrows, PgUp/PgDn, Home/End, Enter, ⌘A, Esc |
| Sparkline and bar cells, pill cells with sign colors | `kind: "spark" \| "bar" \| "pill"` |
| Live re-sort, pause, density, save/restore layout | `setRefreshMs()`, `setPaused()`, `setRowHeight()`, `getState()` / `setState()` |

In React use `<Grid store={quotes} columns={cols} onReady={g => ...} />` from `hypertick/react`.

## AI copilot (demo)

The demo server ([examples/serve.js](examples/serve.js)) adds three Claude-powered features through the official `@anthropic-ai/sdk`. The API key stays on the server.

- **Command bar** (`/` to focus): natural language becomes grid actions using structured output.
  For example, "energy names up more than 1% sorted by volume", "group by sector", "alert me if XH crosses above 400", "show heatmap".
- **Market brief**: a streamed summary of breadth, sector leadership, movers and live signals. It is built only from the snapshot numbers.
- **Explain symbol** (right-click → Ask AI): a streamed explanation of one symbol against its sector, using its 60-second path and the order book.

It uses `claude-opus-5-5` at low effort, with server-side refusal fallback enabled. Run it with `ANTHROPIC_API_KEY=... npm run demo`.
Without a key the command bar falls back to a built-in offline parser, and the AI panel says it's offline.
The demo also runs a local statistical **signal detector** (volume spikes, breakouts and breakdowns via z-scores). It needs no API.

## Recording the broadcast and exporting candles to Excel

`CandleRecorder` turns every tick into OHLCV candles, with VWAP and trade count.
Memory is bounded: per-symbol buffers grow ×2 and then wrap at `maxBars`.
Run it where every tick is visible, such as the feed worker. It can then answer any period at any timeframe that is a multiple of its base interval.

```ts
import { CandleRecorder, toXLSX, downloadBytes } from "hypertick";

const minute = new CandleRecorder({ interval: 60_000, maxBars: 480, trackAll: true }); // every symbol
const second = new CandleRecorder({ interval: 1_000, maxBars: 3_600 });                // opened scripts only
second.track(id);
// per tick:
minute.trade(id, Date.now(), price, size); second.trade(id, Date.now(), price, size);

// 5-minute candles for the last hour, aligned to local time
const rows = minute.range(id, Date.now() - 3_600_000, Date.now(), 300_000, -new Date().getTimezoneOffset() * 60_000);

// real .xlsx (no dependencies): typed dates and numbers, number formats, frozen header, auto-filter
downloadBytes("XH_5m.xlsx", toXLSX([{ name: "XH 5m", columns: [...], rows: [...] }]));
```

In the demo, open a script and click **Export**, or right-click a row → *Export candles…*. You can also type "export 15 min candles for the last 2 hours" in the command bar.
Pick a timeframe (1s–1h) and a period (Last 5m…2h, All recorded, or a custom from/to). The live preview shows the candles before you download.
The workbook has a candle sheet (Date & time, OHLC, Volume, VWAP, Trades, Change, Change %) and a Summary sheet.
Seconds timeframes cover the time since the script was opened. Minute timeframes cover the whole session.

## Making an existing React / Next.js app fast

See [examples/react/Watchlist.tsx](examples/react/Watchlist.tsx).

1. **Move market data out of React state.** Create stores at module scope. Don't use `useState`, Redux, or Context for ticks.
2. **Write ticks to the store, not to `setState`.** `onMessage → quotes.update(...)`.
3. **Price cells use `<Tick/>`.** It renders once, and the DOM is patched directly. Zero re-renders, even with 5,000 rows.
4. **Logic that needs the value uses `useTick`.** Re-renders at most once per frame, and only that component.
5. **Order books use `useBook(book, depth)`.** One render per frame, however many L2 messages arrive.
6. **Heavy feeds go through the worker** (`runFeedWorker` + `attachWorker`). The main thread never calls `JSON.parse`.
7. **Next.js**: put `"use client"` on market components and connect sockets only when `typeof window !== "undefined"`.
   Server Components can render a static table with `data-symbol`/`data-field` attributes; `bindAll(root, store)` brings it to life on the client without hydrating each cell.
8. **Format cheaply**: `fixed(2)` instead of `new Intl.NumberFormat` per render.
9. **Long lists**: combine with virtualization (e.g. TanStack Virtual). `<Tick/>` in each visible row keeps scrolling smooth.

## Worker feed

```js
// feed.worker.js
import { runFeedWorker } from "hypertick/worker";
import { createSocket } from "hypertick";
runFeedWorker({
  fields: ["bid", "ask", "last"],
  connect(emit) {
    const ws = createSocket({ url: "wss://...", onMessage: d => { const m = JSON.parse(d); emit(m.s, { bid: m.b, ask: m.a, last: m.p }); } });
    return () => ws.close();
  },
});

// main thread
attachWorker(new Worker(new URL("./feed.worker.js", import.meta.url), { type: "module" }), quotes);
```
The `fields` list must match the store's fields, in the same order.
