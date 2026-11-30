import { flash as flashCell } from "./dom.js";
import { toXLSX, downloadBytes } from "./xlsx.js";
const NONE = NaN;
const isNum = (k) => k === "number" || k === "pill" || k === "bar";
const defaultFmt = (v) => (Math.abs(v) >= 1000 ? v.toFixed(0) : v.toFixed(2));
// --------------------------------------------------------------- the grid
export class HyperGrid {
    root;
    store;
    opts;
    cols;
    vcols = [];
    totalWidth = 0;
    rowH;
    overscan;
    refreshMs;
    flashMs;
    baseIds;
    items = []; // display list: id >= 0, group = -(gi + 1)
    groups = [];
    collapsed = new Set();
    pinnedRows = [];
    sort = [];
    groupBy = null;
    filters = {};
    quick = "";
    textRank = new Map();
    selected = new Set();
    anchorIndex = -1;
    focusIndex = -1;
    range = null;
    dragging = false;
    paused = false;
    dataDirty = false;
    rendering = false;
    visibleRow;
    pool = [];
    scroller;
    head;
    canvas;
    status;
    menuEl = null;
    timer;
    cleanups = [];
    constructor(root, opts) {
        this.root = root;
        this.opts = opts;
        this.store = opts.store;
        this.rowH = opts.rowHeight ?? 44;
        this.overscan = opts.overscan ?? 6;
        this.refreshMs = opts.refreshMs ?? 1000;
        this.flashMs = opts.flashMs ?? 450;
        this.baseIds = Int32Array.from(opts.ids ?? Array.from({ length: this.store.size }, (_, i) => i));
        this.visibleRow = new Int32Array(Math.max(this.store.size, 16)).fill(-1);
        this.cols = opts.columns.map((c) => {
            const kind = c.kind ?? (c.text || c.render ? "text" : "number");
            return {
                ...c,
                kind,
                width: c.width ?? (kind === "text" ? 160 : 110),
                minWidth: c.minWidth ?? 60,
                hidden: !!c.hidden,
                pinned: !!c.pinned,
                left: 0,
                fi: c.field ? this.store.field(c.field) : -1,
                fmt: c.format ?? defaultFmt,
            };
        });
        injectGridStyles();
        root.classList.add("hg");
        root.innerHTML = "";
        this.scroller = el("div", "hg-scroll");
        this.scroller.tabIndex = 0;
        this.head = el("div", "hg-head");
        this.canvas = el("div", "hg-canvas");
        this.status = el("div", "hg-status");
        this.scroller.append(this.head, this.canvas);
        root.append(this.scroller, this.status);
        this.layout();
        this.rebuild();
        this.bindEvents();
        this.cleanups.push(this.store.subscribeBatch((ids, n) => this.onTicks(ids, n)));
        this.setRefreshMs(this.refreshMs);
    }
    // ============================================================ public API
    setSort(sort) { this.sort = sort.filter((s) => this.col(s.key)); this.rebuild(); this.paintHeader(); this.changed(); }
    getSort() { return this.sort.slice(); }
    setFilter(key, f) {
        if (f)
            this.filters[key] = f;
        else
            delete this.filters[key];
        this.rebuild();
        this.paintHeader();
        this.changed();
    }
    getFilters() { return { ...this.filters }; }
    clearFilters() { this.filters = {}; this.quick = ""; this.rebuild(); this.paintHeader(); this.changed(); }
    setQuickFilter(text) { this.quick = text.trim().toLowerCase(); this.rebuild(); this.changed(); }
    setGroupBy(key) { this.groupBy = key && this.col(key) ? key : null; this.collapsed.clear(); this.rebuild(); this.changed(); }
    getGroupBy() { return this.groupBy; }
    toggleGroup(name) { if (!this.collapsed.delete(name))
        this.collapsed.add(name); this.rebuild(); }
    setAllGroupsCollapsed(collapsed) { this.collapsed = collapsed ? new Set(this.groups.map((g) => g.name)) : new Set(); this.rebuild(); }
    setColumnVisible(key, visible) { const c = this.col(key); if (c) {
        c.hidden = !visible;
        this.relayout();
    } }
    setColumnPinned(key, pinned) { const c = this.col(key); if (c) {
        c.pinned = pinned;
        this.relayout();
    } }
    setColumnWidth(key, w) { const c = this.col(key); if (c) {
        c.width = Math.max(c.minWidth, Math.round(w));
        this.relayout();
    } }
    moveColumn(key, beforeKey) {
        const i = this.cols.findIndex((c) => c.key === key);
        if (i < 0 || key === beforeKey)
            return;
        const [c] = this.cols.splice(i, 1);
        const j = beforeKey ? this.cols.findIndex((x) => x.key === beforeKey) : -1;
        this.cols.splice(j < 0 ? this.cols.length : j, 0, c);
        this.relayout();
    }
    getColumns() { return this.cols; }
    setRowHeight(h) { this.rowH = h; this.relayout(); }
    pinRow(id, pinned) {
        this.pinnedRows = this.pinnedRows.filter((x) => x !== id);
        if (pinned)
            this.pinnedRows.push(id);
        this.rebuild();
        this.changed();
    }
    isRowPinned(id) { return this.pinnedRows.includes(id); }
    select(ids) { this.selected = new Set(ids); this.renderVisible(true); this.emitSelection(); }
    getSelected() { return [...this.selected]; }
    /** Ids in display order (groups excluded, collapsed groups excluded). */
    getDisplayIds() { return this.items.filter((x) => x >= 0); }
    /** Ids that pass the current filters (including rows inside collapsed groups). */
    getFilteredIds() { return [...this.filterIds()]; }
    setPaused(p) { this.paused = p; if (!p) {
        this.renderVisible(false);
        this.rebuild();
    } }
    isPaused() { return this.paused; }
    setRefreshMs(ms) {
        this.refreshMs = ms;
        clearInterval(this.timer);
        this.timer = ms > 0 ? setInterval(() => { if (this.dataDirty && !this.paused)
            this.rebuild(); }, ms) : undefined;
    }
    /** Rebuild order/groups/filters now. */
    refresh() { this.rebuild(); }
    /** Redraw sparkline cells of visible rows (call when series data changes). */
    redrawSparks() {
        if (this.paused)
            return;
        for (const r of this.pool)
            if (r.item >= 0)
                this.vcols.forEach((c, j) => { if (c.kind === "spark")
                    this.drawSpark(r, j, r.item); });
    }
    scrollToId(id) {
        const i = this.items.indexOf(id);
        if (i >= 0)
            this.scroller.scrollTop = Math.max(0, i * this.rowH - this.scroller.clientHeight / 2);
    }
    getState() {
        return {
            columns: this.cols.map((c) => ({ key: c.key, width: c.width, hidden: c.hidden, pinned: c.pinned })),
            sort: this.sort.slice(),
            groupBy: this.groupBy,
            filters: { ...this.filters },
            quick: this.quick,
            rowHeight: this.rowH,
            pinnedRows: this.pinnedRows.slice(),
        };
    }
    setState(s) {
        if (s.columns) {
            const order = s.columns.map((x) => x.key);
            this.cols.sort((a, b) => {
                const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
                return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
            });
            for (const x of s.columns) {
                const c = this.col(x.key);
                if (c) {
                    c.width = x.width;
                    c.hidden = x.hidden;
                    c.pinned = x.pinned;
                }
            }
        }
        if (s.sort)
            this.sort = s.sort.filter((x) => this.col(x.key));
        if (s.groupBy !== undefined)
            this.groupBy = s.groupBy && this.col(s.groupBy) ? s.groupBy : null;
        if (s.filters)
            this.filters = { ...s.filters };
        if (s.quick !== undefined)
            this.quick = s.quick;
        if (s.rowHeight)
            this.rowH = s.rowHeight;
        if (s.pinnedRows)
            this.pinnedRows = s.pinnedRows.slice();
        this.relayout();
    }
    // ------------------------------------------------------------- export
    /** Rows as formatted strings (header first). Defaults to selection, else all filtered rows. */
    toRows(ids = this.selected.size ? this.orderedSelection() : this.exportIds(), raw = false) {
        const cols = this.vcols.filter((c) => c.kind !== "spark");
        const out = [cols.map((c) => c.header)];
        for (const id of ids)
            out.push(cols.map((c) => this.cellString(c, id, raw)));
        return out;
    }
    toCSV(ids) {
        const q = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
        return this.toRows(ids, true).map((r) => r.map(q).join(",")).join("\n");
    }
    /** Excel 2003 XML spreadsheet (opens in Excel / Numbers / Sheets with typed numbers). */
    toExcelXML(ids, sheet = "Sheet1") {
        const cols = this.vcols.filter((c) => c.kind !== "spark");
        const list = ids ?? (this.selected.size ? this.orderedSelection() : this.exportIds());
        const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        let x = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style></Styles><Worksheet ss:Name="${esc(sheet)}"><Table>`;
        x += "<Row>" + cols.map((c) => `<Cell ss:StyleID="h"><Data ss:Type="String">${esc(c.header)}</Data></Cell>`).join("") + "</Row>";
        for (const id of list) {
            x += "<Row>" + cols.map((c) => {
                if (isNum(c.kind)) {
                    const v = this.num(c, id);
                    return v === v ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : "<Cell/>";
                }
                return `<Cell><Data ss:Type="String">${esc(this.cellString(c, id, true))}</Data></Cell>`;
            }).join("") + "</Row>";
        }
        return x + "</Table></Worksheet></Workbook>";
    }
    exportCSV(filename = "export.csv", ids) { download(filename, this.toCSV(ids), "text/csv"); }
    /** Real .xlsx workbook: typed numbers in each column's display format, frozen header, auto-filter. */
    toXLSX(ids, sheet = "Export") {
        const cols = this.vcols.filter((c) => c.kind !== "spark");
        const list = ids ?? (this.selected.size ? this.orderedSelection() : this.exportIds());
        const columns = cols.map((c) => ({ header: c.header, width: Math.max(10, Math.round(c.width / 7)), format: isNum(c.kind) && !c.text ? excelFormat(c) : undefined }));
        const rows = list.map((id) => cols.map((c) => (isNum(c.kind) && !c.text ? this.num(c, id) : this.cellString(c, id, true))));
        return toXLSX([{ name: sheet, columns, rows }]);
    }
    exportExcel(filename = "export.xlsx", ids) { downloadBytes(filename, this.toXLSX(ids)); }
    /** Copy the cell range, else selected rows, as TSV. */
    async copy() {
        let text;
        if (this.range && (this.range.r0 !== this.range.r1 || this.range.c0 !== this.range.c1)) {
            const { r0, r1, c0, c1 } = this.normRange();
            const lines = [];
            for (let r = r0; r <= r1; r++) {
                const id = this.items[r];
                if (id < 0)
                    continue;
                const row = [];
                for (let c = c0; c <= c1; c++)
                    row.push(this.cellString(this.vcols[c], id, false));
                lines.push(row.join("\t"));
            }
            text = lines.join("\n");
        }
        else {
            text = this.toRows(this.selected.size ? this.orderedSelection() : this.focusIndex >= 0 && this.items[this.focusIndex] >= 0 ? [this.items[this.focusIndex]] : []).map((r) => r.join("\t")).join("\n");
        }
        try {
            await navigator.clipboard.writeText(text);
        }
        catch { /* clipboard may be blocked */ }
        this.toast(`Copied ${text ? text.split("\n").length : 0} rows`);
        return text;
    }
    /** Open the column chooser menu at an element. */
    openColumnChooser(anchor) {
        const r = anchor.getBoundingClientRect();
        this.openMenu(r.left, r.bottom + 6, this.columnChooserItems());
    }
    destroy() {
        clearInterval(this.timer);
        this.cleanups.forEach((f) => f());
        this.closeMenu();
        this.root.innerHTML = "";
        this.root.classList.remove("hg");
    }
    // =========================================================== internals
    col(key) { return this.cols.find((c) => c.key === key); }
    changed() { this.opts.onStateChange?.(this.getState()); }
    num(c, id) {
        if (c.fi >= 0)
            return this.store.data[id * this.store.stride + c.fi];
        if (c.value)
            return c.value(id);
        if (c.text)
            return this.rank(c)[id];
        return NaN;
    }
    /** Alphabetical rank of text columns so they sort as numbers (recomputed per rebuild: text may be live). */
    rank(c) {
        let r = this.textRank.get(c.key);
        if (!r) {
            r = new Float64Array(this.store.size);
            const n = this.store.size;
            const txt = new Array(n);
            const ids = new Array(n);
            for (let i = 0; i < n; i++) {
                ids[i] = i;
                txt[i] = c.text(i);
            }
            ids.sort((a, b) => (txt[a] < txt[b] ? -1 : txt[a] > txt[b] ? 1 : 0));
            ids.forEach((id, i) => (r[id] = txt[id] ? i : -1));
            this.textRank.set(c.key, r);
        }
        return r;
    }
    cellString(c, id, raw) {
        if (c.text)
            return c.text(id);
        if (isNum(c.kind)) {
            const v = this.num(c, id);
            if (v !== v)
                return "";
            return raw ? String(v) : c.fmt(v);
        }
        return this.opts.rowLabel?.(id) ?? this.store.symbol(id);
    }
    // -------------------------------------------------------------- layout
    layout() {
        const vis = this.cols.filter((c) => !c.hidden);
        this.vcols = [...vis.filter((c) => c.pinned), ...vis.filter((c) => !c.pinned)];
        let x = 0;
        for (const c of this.vcols) {
            c.left = x;
            x += c.width;
        }
        this.totalWidth = x;
        this.root.style.setProperty("--hg-row-h", this.rowH + "px");
        this.buildHeader();
        this.pool.forEach((r) => r.el.remove());
        this.pool = [];
        this.visibleRow.fill(-1);
    }
    relayout() {
        this.layout();
        this.rebuild();
        this.changed();
    }
    buildHeader() {
        this.head.innerHTML = "";
        this.head.style.width = this.totalWidth + "px";
        const lastPinned = this.vcols.filter((c) => c.pinned).at(-1);
        this.vcols.forEach((c) => {
            const h = el("div", "hg-hcell");
            if (c.className)
                h.classList.add(...c.className.split(" "));
            h.dataset.key = c.key;
            h.style.width = c.width + "px";
            if (c.pinned) {
                h.classList.add("hg-pin");
                h.style.left = c.left + "px";
            }
            if (c === lastPinned)
                h.classList.add("hg-pin-last");
            if (isNum(c.kind) || c.align === "right")
                h.classList.add("hg-right");
            h.draggable = true;
            const label = el("span", "hg-hlabel");
            label.textContent = c.header;
            const sortI = el("span", "hg-sort");
            const filt = el("span", "hg-filter-dot");
            const menu = el("button", "hg-hmenu");
            menu.type = "button";
            menu.innerHTML = "&#8942;";
            menu.title = "Column menu";
            const grip = el("div", "hg-resize");
            h.append(label, filt, sortI, menu, grip);
            this.head.appendChild(h);
        });
        this.paintHeader();
    }
    paintHeader() {
        this.head.querySelectorAll(".hg-hcell").forEach((h) => {
            const key = h.dataset.key;
            const si = this.sort.findIndex((s) => s.key === key);
            const s = h.querySelector(".hg-sort");
            if (si >= 0) {
                h.setAttribute("aria-sort", this.sort[si].dir === 1 ? "ascending" : "descending");
                s.textContent = (this.sort[si].dir === 1 ? "↑" : "↓") + (this.sort.length > 1 ? String(si + 1) : "");
            }
            else {
                h.removeAttribute("aria-sort");
                s.textContent = "";
            }
            h.classList.toggle("hg-filtered", key in this.filters);
        });
    }
    // --------------------------------------------------------------- model
    filterIds() {
        const fs = Object.entries(this.filters).map(([k, f]) => [this.col(k), f]).filter(([c]) => c);
        const q = this.quick;
        const textCols = this.cols.filter((c) => c.text);
        if (!fs.length && !q)
            return this.baseIds;
        const out = [];
        outer: for (let i = 0; i < this.baseIds.length; i++) {
            const id = this.baseIds[i];
            if (q) {
                let hit = this.store.symbol(id).toLowerCase().includes(q);
                for (let k = 0; !hit && k < textCols.length; k++)
                    hit = textCols[k].text(id).toLowerCase().includes(q);
                if (!hit)
                    continue;
            }
            for (const [c, f] of fs) {
                if (f.type === "set") {
                    if (!f.values.includes(c.text ? c.text(id) : this.cellString(c, id, true)))
                        continue outer;
                }
                else if (f.type === "text") {
                    if (!this.cellString(c, id, true).toLowerCase().includes(f.contains.toLowerCase()))
                        continue outer;
                }
                else {
                    const v = this.num(c, id);
                    if (v !== v)
                        continue outer;
                    const ok = f.op === ">" ? v > f.value : f.op === "<" ? v < f.value : f.op === ">=" ? v >= f.value
                        : f.op === "<=" ? v <= f.value : f.op === "=" ? v === f.value : v >= f.value && v <= (f.value2 ?? f.value);
                    if (!ok)
                        continue outer;
                }
            }
            out.push(id);
        }
        return Int32Array.from(out);
    }
    sortIds(ids) {
        if (!this.sort.length)
            return ids;
        const keys = this.sort.map((s) => {
            const c = this.col(s.key);
            const k = new Float64Array(this.store.size);
            for (let i = 0; i < ids.length; i++)
                k[ids[i]] = this.num(c, ids[i]);
            return { k, dir: s.dir };
        });
        const out = ids === this.baseIds ? ids.slice() : ids;
        out.sort((a, b) => {
            for (const { k, dir } of keys) {
                const x = k[a], y = k[b];
                if (x === y)
                    continue;
                if (x !== x)
                    return 1;
                if (y !== y)
                    return -1;
                return (x - y) * dir;
            }
            return a - b;
        });
        return out;
    }
    rebuild() {
        this.dataDirty = false;
        this.textRank.clear();
        const pinned = new Set(this.pinnedRows);
        let ids = this.sortIds(this.filterIds());
        if (pinned.size)
            ids = ids.filter((id) => !pinned.has(id));
        const items = this.pinnedRows.slice();
        this.groups = [];
        if (this.groupBy) {
            const gc = this.col(this.groupBy);
            const byName = new Map();
            for (let i = 0; i < ids.length; i++) {
                const id = ids[i];
                const name = this.cellString(gc, id, true) || "—";
                let arr = byName.get(name);
                if (!arr)
                    byName.set(name, (arr = []));
                arr.push(id);
            }
            const aggCols = this.vcols;
            for (const [name, gids] of byName) {
                const agg = new Float64Array(aggCols.length).fill(NaN);
                aggCols.forEach((c, j) => { if (c.agg && isNum(c.kind))
                    agg[j] = aggregate(gids.map((id) => this.num(c, id)), c.agg); });
                this.groups.push({ name, ids: gids, agg });
            }
            // Order groups by the primary sort column's aggregate when it has one, else by name.
            const primary = this.sort[0];
            const pj = primary ? aggCols.findIndex((c) => c.key === primary.key && c.agg) : -1;
            this.groups.sort((a, b) => pj >= 0 ? ((a.agg[pj] - b.agg[pj]) * primary.dir || 0) : a.name.localeCompare(b.name));
            this.groups.forEach((g, gi) => {
                items.push(-(gi + 1));
                if (!this.collapsed.has(g.name))
                    for (const id of g.ids)
                        items.push(id);
            });
        }
        else {
            for (let i = 0; i < ids.length; i++)
                items.push(ids[i]);
        }
        const changed = items.length !== this.items.length || items.some((x, i) => x !== this.items[i]);
        this.items = items;
        this.canvas.style.height = items.length * this.rowH + "px";
        this.canvas.style.width = this.totalWidth + "px";
        this.renderVisible(true);
        if (changed)
            this.opts.onModelChange?.(this.getDisplayIds());
    }
    // ---------------------------------------------------------- rendering
    onTicks(ids, n) {
        this.dataDirty = true;
        if (this.paused)
            return;
        if (this.visibleRow.length < this.store.size) {
            const v = new Int32Array(this.store.size * 2).fill(-1);
            v.set(this.visibleRow);
            this.visibleRow = v;
        }
        for (let i = 0; i < n; i++) {
            const p = this.visibleRow[ids[i]];
            if (p >= 0)
                this.fillRow(this.pool[p], ids[i], true);
        }
    }
    scheduleRender = () => {
        if (this.rendering)
            return;
        this.rendering = true;
        requestAnimationFrame(() => { this.rendering = false; this.renderVisible(false); });
    };
    renderVisible(force) {
        const top = this.scroller.scrollTop;
        const h = this.scroller.clientHeight || 600;
        const first = Math.max(0, Math.floor(top / this.rowH) - this.overscan);
        const last = Math.min(this.items.length, Math.ceil((top + h) / this.rowH) + this.overscan);
        const need = last - first;
        while (this.pool.length < need)
            this.pool.push(this.makeRow());
        // Release rows that fall out of view, keep the ones still visible in place.
        const keep = new Map();
        const free = [];
        for (const r of this.pool) {
            if (!force && r.index >= first && r.index < last && r.item === this.items[r.index])
                keep.set(r.index, r);
            else
                free.push(r);
        }
        for (const r of free) {
            if (r.item >= 0 && this.visibleRow[r.item] === this.pool.indexOf(r))
                this.visibleRow[r.item] = -1;
            r.item = NONE;
            r.index = -1;
        }
        let fi = 0;
        for (let i = first; i < last; i++) {
            let r = keep.get(i);
            if (!r) {
                r = free[fi++];
                this.assign(r, i);
            }
            else
                this.paintRowState(r);
        }
        for (; fi < free.length; fi++)
            free[fi].el.style.display = "none";
        this.paintStatus();
    }
    makeRow() {
        const row = el("div", "hg-row");
        row.style.width = this.totalWidth + "px";
        const r = { el: row, cells: [], texts: [], spans: [], bars: [], canvases: [], last: [], index: -1, item: NONE };
        const lastPinned = this.vcols.filter((c) => c.pinned).at(-1);
        this.vcols.forEach((c, j) => {
            const cell = el("div", "hg-cell");
            if (c.className)
                cell.classList.add(...c.className.split(" "));
            cell.dataset.c = String(j);
            cell.style.width = c.width + "px";
            if (c.pinned) {
                cell.classList.add("hg-pin");
                cell.style.left = c.left + "px";
            }
            if (c === lastPinned)
                cell.classList.add("hg-pin-last");
            if (isNum(c.kind) || c.align === "right")
                cell.classList.add("hg-right", "hg-num");
            if (c.align === "center")
                cell.classList.add("hg-center");
            let span = null, text = null, bar = null, cv = null;
            if (c.kind === "spark") {
                cv = document.createElement("canvas");
                cv.className = "hg-spark";
                cell.appendChild(cv);
            }
            else if (!c.render) {
                if (c.kind === "bar") {
                    bar = el("div", "hg-bar");
                    cell.appendChild(bar);
                }
                span = el("span", c.kind === "pill" ? "hg-v hg-pill" : "hg-v");
                text = document.createTextNode("");
                span.appendChild(text);
                cell.appendChild(span);
            }
            r.cells.push(cell);
            r.spans.push(span);
            r.texts.push(text);
            r.bars.push(bar);
            r.canvases.push(cv);
            r.last.push("\u0000");
            row.appendChild(cell);
        });
        this.canvas.appendChild(row);
        return r;
    }
    assign(r, index) {
        const item = this.items[index];
        r.index = index;
        r.item = item;
        r.el.style.display = "";
        r.el.style.transform = `translateY(${index * this.rowH}px)`;
        r.el.dataset.i = String(index);
        r.last.fill("\u0000");
        for (const c of r.cells)
            c.removeAttribute("data-tick");
        if (item >= 0) {
            this.visibleRow[item] = this.pool.indexOf(r);
            r.el.classList.remove("hg-group");
            this.fillRow(r, item, false);
        }
        else {
            r.el.classList.add("hg-group");
            this.fillGroup(r, this.groups[-item - 1]);
        }
        this.paintRowState(r);
    }
    fillRow(r, id, live) {
        const vc = this.vcols;
        for (let j = 0; j < vc.length; j++) {
            const c = vc[j];
            if (c.render) {
                if (!live)
                    c.render(id, r.cells[j]);
                continue;
            }
            if (c.kind === "spark") {
                if (!live)
                    this.drawSpark(r, j, id);
                continue;
            }
            let s, v = NaN;
            if (c.text)
                s = c.text(id);
            else {
                v = this.num(c, id);
                s = v !== v ? "" : c.fmt(v);
            }
            if (s === r.last[j])
                continue;
            r.last[j] = s;
            r.texts[j].data = s;
            if (c.kind === "pill")
                r.spans[j].dataset.sign = v > 0 ? "pos" : v < 0 ? "neg" : "zero";
            if (c.kind === "bar") {
                const max = c.barMax?.() ?? 1;
                r.bars[j].style.transform = `scaleX(${v === v && max > 0 ? Math.min(1, Math.max(0, v / max)) : 0})`;
            }
            if (live && c.fi >= 0 && c.flash !== false) {
                const d = this.store.dir[id * this.store.stride + c.fi];
                if (d)
                    flashCell(r.cells[j], d, this.flashMs);
            }
        }
    }
    fillGroup(r, g) {
        this.vcols.forEach((c, j) => {
            const cell = r.cells[j];
            if (j === 0) {
                const open = !this.collapsed.has(g.name);
                cell.innerHTML = "";
                const t = el("span", "hg-glabel");
                t.innerHTML = `<span class="hg-caret">${open ? "▾" : "▸"}</span>`;
                t.append(document.createTextNode(g.name), Object.assign(el("span", "hg-gcount"), { textContent: String(g.ids.length) }));
                cell.appendChild(t);
                r.last[j] = "\u0000";
                return;
            }
            if (c.render) {
                cell.innerHTML = "";
                return;
            }
            if (c.kind === "spark") {
                const cv = r.canvases[j];
                cv?.getContext("2d")?.clearRect(0, 0, cv.width, cv.height);
                return;
            }
            const v = g.agg[j];
            const s = v === v ? c.fmt(v) : "";
            if (r.texts[j])
                r.texts[j].data = s;
            if (c.kind === "pill" && r.spans[j])
                r.spans[j].dataset.sign = v > 0 ? "pos" : v < 0 ? "neg" : "zero";
            if (c.kind === "bar" && r.bars[j])
                r.bars[j].style.transform = "scaleX(0)";
            r.last[j] = "\u0000";
        });
        // Restore first-cell structure for data rows later.
        const c0 = this.vcols[0];
        if (c0 && !c0.render && r.spans[0]) {
            // first column is a plain cell: we replaced its children; rebuild on next data assign
            r.spans[0] = null;
        }
    }
    paintRowState(r) {
        const id = r.item;
        r.el.classList.toggle("hg-selected", id >= 0 && this.selected.has(id));
        r.el.classList.toggle("hg-focus", r.index === this.focusIndex);
        r.el.classList.toggle("hg-pinned-row", id >= 0 && this.pinnedRows.includes(id));
        const rg = this.normRange();
        for (let j = 0; j < r.cells.length; j++) {
            const inR = !!rg && r.index >= rg.r0 && r.index <= rg.r1 && j >= rg.c0 && j <= rg.c1 && (rg.r0 !== rg.r1 || rg.c0 !== rg.c1);
            r.cells[j].classList.toggle("hg-inrange", inR);
        }
        // If a group row clobbered a plain first cell, rebuild it.
        if (id >= 0 && !r.spans[0] && this.vcols[0] && !this.vcols[0].render && this.vcols[0].kind !== "spark") {
            const cell = r.cells[0];
            cell.innerHTML = "";
            const span = el("span", "hg-v");
            const t = document.createTextNode("");
            span.appendChild(t);
            cell.appendChild(span);
            r.spans[0] = span;
            r.texts[0] = t;
            r.last[0] = "\u0000";
            this.fillRow(r, id, false);
        }
    }
    drawSpark(r, j, id) {
        const cv = r.canvases[j];
        const c = this.vcols[j];
        const data = c.spark?.(id);
        const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
        const w = c.width - 24, h = Math.max(12, this.rowH - 18);
        if (cv.width !== w * dpr) {
            cv.width = w * dpr;
            cv.height = h * dpr;
            cv.style.width = w + "px";
            cv.style.height = h + "px";
        }
        const ctx = cv.getContext("2d");
        if (!ctx)
            return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (!data || data.length < 2)
            return;
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < data.length; i++) {
            const v = data[i];
            if (v < lo)
                lo = v;
            if (v > hi)
                hi = v;
        }
        const span = hi - lo || 1;
        const up = data[data.length - 1] >= data[0];
        const css = getComputedStyle(this.root);
        ctx.strokeStyle = css.getPropertyValue(up ? "--hg-up" : "--hg-down").trim() || (up ? "#22c55e" : "#f43f5e");
        ctx.lineWidth = 1.5;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (let i = 0; i < data.length; i++) {
            const x = (i / (data.length - 1)) * (w - 2) + 1;
            const y = h - 2 - ((data[i] - lo) / span) * (h - 4);
            if (i)
                ctx.lineTo(x, y);
            else
                ctx.moveTo(x, y);
        }
        ctx.stroke();
    }
    // ------------------------------------------------------------ status
    paintStatus() {
        const total = this.baseIds.length;
        const shown = this.groups.length ? this.groups.reduce((n, g) => n + g.ids.length, 0) + this.pinnedRows.length : this.items.length;
        let left = `<b>${shown.toLocaleString()}</b> of ${total.toLocaleString()} rows`;
        if (this.groups.length)
            left += ` · ${this.groups.length} groups`;
        if (this.selected.size)
            left += ` · <b>${this.selected.size.toLocaleString()}</b> selected`;
        if (this.paused)
            left += ` · <span class="hg-paused">paused</span>`;
        let right = "";
        const rg = this.normRange();
        if (rg && (rg.r0 !== rg.r1 || rg.c0 !== rg.c1)) {
            const vals = [];
            for (let r = rg.r0; r <= rg.r1; r++) {
                const id = this.items[r];
                if (id < 0)
                    continue;
                for (let c = rg.c0; c <= rg.c1; c++) {
                    const col = this.vcols[c];
                    if (isNum(col.kind) && !col.text) {
                        const v = this.num(col, id);
                        if (v === v)
                            vals.push(v);
                    }
                }
            }
            if (vals.length) {
                const sum = vals.reduce((a, b) => a + b, 0);
                const f = (v) => (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + "M" : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + "K" : v.toFixed(2));
                right = `Count <b>${vals.length}</b> · Sum <b>${f(sum)}</b> · Avg <b>${f(sum / vals.length)}</b> · Min <b>${f(Math.min(...vals))}</b> · Max <b>${f(Math.max(...vals))}</b>`;
            }
        }
        this.status.innerHTML = `<span>${left}</span><span>${right}</span>`;
    }
    // ------------------------------------------------------------ events
    bindEvents() {
        const on = (t, type, fn, o) => {
            t.addEventListener(type, fn, o);
            this.cleanups.push(() => t.removeEventListener(type, fn, o));
        };
        on(this.scroller, "scroll", this.scheduleRender, { passive: true });
        if (typeof ResizeObserver !== "undefined") {
            const ro = new ResizeObserver(() => this.scheduleRender());
            ro.observe(this.scroller);
            this.cleanups.push(() => ro.disconnect());
        }
        // ---- header: sort, menu, resize, reorder
        on(this.head, "click", (e) => {
            const t = e.target;
            const h = t.closest(".hg-hcell");
            if (!h || t.closest(".hg-resize"))
                return;
            const key = h.dataset.key;
            if (t.closest(".hg-hmenu")) {
                const r = t.getBoundingClientRect();
                this.openMenu(r.left, r.bottom + 4, this.headerMenu(key, t));
                return;
            }
            const c = this.col(key);
            if (c.sortable === false)
                return;
            const cur = this.sort.find((s) => s.key === key);
            const nextDir = !cur ? (c.kind === "text" ? 1 : -1) : cur.dir === (c.kind === "text" ? 1 : -1) ? (cur.dir === 1 ? -1 : 1) : 0;
            let next = e.shiftKey ? this.sort.filter((s) => s.key !== key) : [];
            if (nextDir)
                next = e.shiftKey ? [...next, { key, dir: nextDir }] : [{ key, dir: nextDir }];
            this.setSort(next);
        });
        on(this.head, "contextmenu", (e) => {
            const h = e.target.closest(".hg-hcell");
            if (!h)
                return;
            e.preventDefault();
            this.openMenu(e.clientX, e.clientY, this.headerMenu(h.dataset.key, h));
        });
        on(this.head, "mousedown", (e) => {
            const g = e.target.closest(".hg-resize");
            if (!g)
                return;
            e.preventDefault();
            const key = g.parentElement.dataset.key;
            const c = this.col(key);
            const x0 = e.clientX, w0 = c.width;
            const move = (ev) => {
                c.width = Math.max(c.minWidth, w0 + ev.clientX - x0);
                const h = g.parentElement;
                h.style.width = c.width + "px";
            };
            const up = () => { removeEventListener("mousemove", move); removeEventListener("mouseup", up); this.relayout(); };
            addEventListener("mousemove", move);
            addEventListener("mouseup", up);
        });
        on(this.head, "dblclick", (e) => {
            const g = e.target.closest(".hg-resize");
            if (g)
                this.autosize(g.parentElement.dataset.key);
        });
        let dragKey = null;
        on(this.head, "dragstart", (e) => {
            const h = e.target.closest(".hg-hcell");
            if (!h)
                return;
            dragKey = h.dataset.key;
            e.dataTransfer?.setData("text/plain", dragKey);
            h.classList.add("hg-dragging");
        });
        on(this.head, "dragover", (e) => {
            if (!dragKey)
                return;
            e.preventDefault();
            this.head.querySelectorAll(".hg-dropbefore").forEach((x) => x.classList.remove("hg-dropbefore"));
            e.target.closest(".hg-hcell")?.classList.add("hg-dropbefore");
        });
        on(this.head, "drop", (e) => {
            e.preventDefault();
            const h = e.target.closest(".hg-hcell");
            if (dragKey && h && h.dataset.key !== dragKey) {
                const target = this.col(h.dataset.key);
                const moved = this.col(dragKey);
                moved.pinned = target.pinned;
                this.moveColumn(dragKey, h.dataset.key);
            }
            dragKey = null;
        });
        on(this.head, "dragend", () => {
            dragKey = null;
            this.head.querySelectorAll(".hg-dropbefore,.hg-dragging").forEach((x) => x.classList.remove("hg-dropbefore", "hg-dragging"));
        });
        // ---- body: select, range, group toggle, context menu
        const hit = (e) => {
            const row = e.target.closest(".hg-row");
            const cell = e.target.closest(".hg-cell");
            if (!row)
                return null;
            return { index: +row.dataset.i, c: cell ? +cell.dataset.c : 0 };
        };
        on(this.canvas, "mousedown", (e) => {
            if (e.button !== 0)
                return;
            const h = hit(e);
            if (!h)
                return;
            this.scroller.focus({ preventScroll: true });
            const item = this.items[h.index];
            if (item < 0) {
                this.toggleGroup(this.groups[-item - 1].name);
                return;
            }
            if (e.shiftKey && this.anchorIndex >= 0) {
                this.selectRange(this.anchorIndex, h.index, e.metaKey || e.ctrlKey);
                this.range = { r0: this.anchorIndex, c0: this.range?.c0 ?? h.c, r1: h.index, c1: h.c };
            }
            else if (e.metaKey || e.ctrlKey) {
                if (!this.selected.delete(item))
                    this.selected.add(item);
                this.anchorIndex = h.index;
                this.range = null;
            }
            else {
                this.selected = new Set([item]);
                this.anchorIndex = h.index;
                this.range = { r0: h.index, c0: h.c, r1: h.index, c1: h.c };
                this.dragging = true;
            }
            this.focusIndex = h.index;
            this.renderVisible(false);
            this.emitSelection();
        });
        on(this.canvas, "mousemove", (e) => {
            if (!this.dragging || !(e.buttons & 1) || !this.range)
                return;
            const h = hit(e);
            if (!h || (h.index === this.range.r1 && h.c === this.range.c1))
                return;
            this.range.r1 = h.index;
            this.range.c1 = h.c;
            this.selectRange(this.range.r0, h.index, false);
            this.renderVisible(false);
        });
        on(window, "mouseup", () => {
            if (this.dragging) {
                this.dragging = false;
                this.emitSelection();
            }
        });
        on(this.canvas, "dblclick", (e) => {
            const h = hit(e);
            const item = h ? this.items[h.index] : -1;
            if (item >= 0)
                this.opts.onRowActivate?.(item);
        });
        on(this.canvas, "contextmenu", (e) => {
            const h = hit(e);
            if (!h)
                return;
            const item = this.items[h.index];
            if (item < 0)
                return;
            e.preventDefault();
            if (!this.selected.has(item)) {
                this.selected = new Set([item]);
                this.focusIndex = h.index;
                this.renderVisible(false);
                this.emitSelection();
            }
            this.openMenu(e.clientX, e.clientY, this.rowMenu(item));
        });
        // ---- keyboard
        on(this.scroller, "keydown", (e) => {
            const mod = e.metaKey || e.ctrlKey;
            if (mod && e.key.toLowerCase() === "c") {
                e.preventDefault();
                void this.copy();
                return;
            }
            if (mod && e.key.toLowerCase() === "a") {
                e.preventDefault();
                this.select(this.getDisplayIds());
                return;
            }
            if (e.key === "Escape") {
                this.range = null;
                this.select([]);
                this.closeMenu();
                return;
            }
            const page = Math.max(1, Math.floor(this.scroller.clientHeight / this.rowH) - 1);
            const delta = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "PageDown" ? page : e.key === "PageUp" ? -page : 0;
            let to = -1;
            if (delta)
                to = Math.min(this.items.length - 1, Math.max(0, (this.focusIndex < 0 ? -1 : this.focusIndex) + delta));
            else if (e.key === "Home")
                to = 0;
            else if (e.key === "End")
                to = this.items.length - 1;
            if (to >= 0) {
                e.preventDefault();
                if (e.shiftKey && this.anchorIndex >= 0)
                    this.selectRange(this.anchorIndex, to, false);
                else {
                    const id = this.items[to];
                    this.selected = new Set(id >= 0 ? [id] : []);
                    this.anchorIndex = to;
                }
                this.focusIndex = to;
                this.range = null;
                this.ensureVisible(to);
                this.renderVisible(false);
                this.emitSelection();
                return;
            }
            if (e.key === "Enter" && this.focusIndex >= 0) {
                const id = this.items[this.focusIndex];
                if (id < 0)
                    this.toggleGroup(this.groups[-id - 1].name);
                else
                    this.opts.onRowActivate?.(id);
            }
            if (e.key === " " && this.focusIndex >= 0) {
                e.preventDefault();
                const id = this.items[this.focusIndex];
                if (id >= 0)
                    this.pinRow(id, !this.isRowPinned(id));
            }
        });
        on(document, "mousedown", (e) => { if (this.menuEl && !this.menuEl.contains(e.target))
            this.closeMenu(); });
    }
    ensureVisible(i) {
        const top = i * this.rowH, s = this.scroller;
        const headH = this.head.offsetHeight;
        if (top < s.scrollTop)
            s.scrollTop = top;
        else if (top + this.rowH > s.scrollTop + s.clientHeight - headH)
            s.scrollTop = top + this.rowH - s.clientHeight + headH;
    }
    selectRange(a, b, additive) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        if (!additive)
            this.selected.clear();
        for (let i = lo; i <= hi; i++) {
            const id = this.items[i];
            if (id >= 0)
                this.selected.add(id);
        }
    }
    normRange() {
        const r = this.range;
        if (!r)
            return null;
        return { r0: Math.min(r.r0, r.r1), r1: Math.max(r.r0, r.r1), c0: Math.min(r.c0, r.c1), c1: Math.max(r.c0, r.c1) };
    }
    orderedSelection() { return this.items.filter((x) => x >= 0 && this.selected.has(x)); }
    exportIds() { return [...this.pinnedRows, ...this.sortIds(this.filterIds()).filter((x) => !this.pinnedRows.includes(x))]; }
    emitSelection() { this.paintStatus(); this.opts.onSelectionChange?.(this.getSelected()); }
    autosize(key) {
        const c = this.col(key);
        if (!c)
            return;
        let max = c.header.length * 8 + 48;
        for (const r of this.pool) {
            const j = this.vcols.indexOf(c);
            const cell = r.cells[j];
            if (cell)
                max = Math.max(max, cell.firstElementChild?.scrollWidth ?? 0);
        }
        this.setColumnWidth(key, max + 36);
    }
    // -------------------------------------------------------------- menus
    headerMenu(key, anchor) {
        const c = this.col(key);
        const items = [];
        if (c.sortable !== false) {
            items.push({ label: "Sort ascending", hint: "↑", action: () => this.setSort([{ key, dir: 1 }]) }, { label: "Sort descending", hint: "↓", action: () => this.setSort([{ key, dir: -1 }]) }, { label: "Add to sort", hint: "⇧ click", action: () => this.setSort([...this.sort.filter((s) => s.key !== key), { key, dir: -1 }]) });
            if (this.sort.length)
                items.push({ label: "Clear sort", action: () => this.setSort([]) });
            items.push({ separator: true });
        }
        if (c.filterable !== false && c.kind !== "spark") {
            items.push({ label: "Filter…", hint: key in this.filters ? "on" : "", action: () => this.openFilter(c, anchor) });
            if (key in this.filters)
                items.push({ label: "Clear filter", action: () => this.setFilter(key, null) });
            items.push({ separator: true });
        }
        if (c.text && c.groupable !== false) {
            items.push(this.groupBy === key
                ? { label: "Ungroup", action: () => this.setGroupBy(null) }
                : { label: `Group by ${c.header}`, action: () => this.setGroupBy(key) });
        }
        if (this.groupBy) {
            items.push({ label: "Expand all groups", action: () => this.setAllGroupsCollapsed(false) }, { label: "Collapse all groups", action: () => this.setAllGroupsCollapsed(true) });
        }
        items.push({ label: c.pinned ? "Unpin column" : "Pin column left", action: () => this.setColumnPinned(key, !c.pinned) }, { label: "Autosize column", action: () => this.autosize(key) }, { label: "Hide column", action: () => this.setColumnVisible(key, false), disabled: this.vcols.length <= 1 }, { separator: true }, { label: "Choose columns…", action: () => { const r = anchor.getBoundingClientRect(); this.openMenu(r.left, r.bottom + 4, this.columnChooserItems()); } });
        return items;
    }
    columnChooserItems() {
        return this.cols.map((c) => ({
            label: c.header,
            checked: !c.hidden,
            keepOpen: true,
            action: () => this.setColumnVisible(c.key, c.hidden),
        }));
    }
    rowMenu(id) {
        const sel = this.orderedSelection();
        const many = sel.length > 1;
        const label = this.opts.rowLabel?.(id) ?? this.store.symbol(id);
        const defaults = [
            { label: this.isRowPinned(id) ? `Unpin ${label}` : `Pin ${label} to top`, hint: "Space", action: () => this.pinRow(id, !this.isRowPinned(id)) },
            { separator: true },
            { label: many ? `Copy ${sel.length} rows` : "Copy row", hint: "⌘C", action: () => void this.copy() },
            { label: many ? `Export ${sel.length} rows to CSV` : "Export all to CSV", action: () => this.exportCSV() },
            { label: many ? `Export ${sel.length} rows to Excel` : "Export all to Excel", action: () => this.exportExcel() },
            { separator: true },
            { label: "Select all", hint: "⌘A", action: () => this.select(this.getDisplayIds()) },
        ];
        return this.opts.contextMenu ? this.opts.contextMenu(id, defaults) : defaults;
    }
    openFilter(c, anchor) {
        this.closeMenu();
        const box = el("div", "hg-menu hg-filterbox");
        const cur = this.filters[c.key];
        if (c.text) {
            const values = [...new Set(Array.from(this.baseIds, (id) => c.text(id)))].sort();
            const chosen = new Set(cur?.type === "set" ? cur.values : values);
            box.innerHTML = `<div class="hg-ftitle">Filter ${c.header}</div><input class="hg-in" placeholder="Search values…"/><div class="hg-flist"></div><div class="hg-factions"><button data-a="all">All</button><button data-a="none">None</button><span></span><button data-a="apply" class="hg-primary">Apply</button></div>`;
            const list = box.querySelector(".hg-flist");
            const draw = (q = "") => {
                list.innerHTML = values.filter((v) => v.toLowerCase().includes(q)).map((v) => `<label><input type="checkbox" value="${escapeHtml(v)}" ${chosen.has(v) ? "checked" : ""}/> ${escapeHtml(v)}</label>`).join("");
            };
            draw();
            box.querySelector(".hg-in").oninput = (e) => draw(e.target.value.toLowerCase());
            list.onchange = (e) => { const i = e.target; if (i.checked)
                chosen.add(i.value);
            else
                chosen.delete(i.value); };
            box.onclick = (e) => {
                const a = e.target.dataset.a;
                if (a === "all") {
                    values.forEach((v) => chosen.add(v));
                    draw();
                }
                if (a === "none") {
                    chosen.clear();
                    draw();
                }
                if (a === "apply") {
                    this.setFilter(c.key, chosen.size === values.length ? null : { type: "set", values: [...chosen] });
                    this.closeMenu();
                }
            };
        }
        else {
            const f = cur?.type === "number" ? cur : null;
            box.innerHTML = `<div class="hg-ftitle">Filter ${c.header}</div>
        <select class="hg-in" data-k="op">${[">", ">=", "<", "<=", "=", "between"].map((o) => `<option ${f?.op === o ? "selected" : ""}>${o}</option>`).join("")}</select>
        <input class="hg-in" data-k="v" type="number" step="any" placeholder="Value" value="${f ? f.value : ""}"/>
        <input class="hg-in" data-k="v2" type="number" step="any" placeholder="and…" value="${f?.value2 ?? ""}" style="display:${f?.op === "between" ? "" : "none"}"/>
        <div class="hg-factions"><button data-a="clear">Clear</button><span></span><button data-a="apply" class="hg-primary">Apply</button></div>`;
            const op = box.querySelector("[data-k=op]");
            const v2 = box.querySelector("[data-k=v2]");
            op.onchange = () => (v2.style.display = op.value === "between" ? "" : "none");
            const apply = () => {
                const v = parseFloat(box.querySelector("[data-k=v]").value);
                if (v !== v)
                    return this.setFilter(c.key, null);
                this.setFilter(c.key, { type: "number", op: op.value, value: v, value2: parseFloat(v2.value) });
            };
            box.onkeydown = (e) => { if (e.key === "Enter") {
                apply();
                this.closeMenu();
            } };
            box.onclick = (e) => {
                const a = e.target.dataset.a;
                if (a === "clear") {
                    this.setFilter(c.key, null);
                    this.closeMenu();
                }
                if (a === "apply") {
                    apply();
                    this.closeMenu();
                }
            };
        }
        this.showFloating(box, anchor.getBoundingClientRect().left, anchor.getBoundingClientRect().bottom + 6);
        box.querySelector("input,select")?.focus();
    }
    /** Generic floating menu (also used by apps for their own menus). */
    openMenu(x, y, items) {
        this.closeMenu();
        const m = el("div", "hg-menu");
        for (const it of items) {
            if (it.separator) {
                m.appendChild(el("div", "hg-sep"));
                continue;
            }
            const b = el("button", "hg-mi");
            b.type = "button";
            b.disabled = !!it.disabled;
            b.innerHTML = `<span class="hg-check">${it.checked === undefined ? "" : it.checked ? "✓" : ""}</span><span class="hg-ml">${escapeHtml(it.label ?? "")}</span><span class="hg-mh">${escapeHtml(it.hint ?? "")}</span>`;
            b.onclick = () => {
                if (!it.keepOpen) {
                    this.closeMenu();
                    it.action?.();
                    return;
                }
                it.action?.();
                it.checked = !it.checked;
                b.querySelector(".hg-check").textContent = it.checked ? "✓" : "";
            };
            m.appendChild(b);
        }
        this.showFloating(m, x, y);
    }
    showFloating(m, x, y) {
        m.classList.add("hg-floating");
        m.addEventListener("keydown", (e) => { if (e.key === "Escape")
            this.closeMenu(); });
        this.root.appendChild(m);
        const r = m.getBoundingClientRect();
        m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + "px";
        m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + "px";
        this.menuEl = m;
    }
    closeMenu() {
        this.menuEl?.remove();
        this.menuEl = null;
    }
    toast(msg) {
        const t = el("div", "hg-toast");
        t.textContent = msg;
        this.root.appendChild(t);
        setTimeout(() => t.remove(), 1600);
    }
}
// ------------------------------------------------------------------ utils
function el(tag, cls) {
    const e = document.createElement(tag);
    e.className = cls;
    return e;
}
function escapeHtml(s) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
/** Guess an Excel number format from a column's formatter output. */
function excelFormat(c) {
    const sample = c.fmt(1234.5678);
    const dec = (sample.match(/\.(\d+)/)?.[1] ?? "").length;
    if (sample.endsWith("%"))
        return "0." + "0".repeat(Math.max(2, dec)) + "\"%\"";
    if (/[KMB]$/.test(sample))
        return "#,##0";
    return dec ? "#,##0." + "0".repeat(dec) : "#,##0";
}
function aggregate(vals, agg) {
    let n = 0, sum = 0, min = Infinity, max = -Infinity;
    for (const v of vals) {
        if (v !== v)
            continue;
        n++;
        sum += v;
        if (v < min)
            min = v;
        if (v > max)
            max = v;
    }
    if (agg === "count")
        return vals.length;
    if (!n)
        return NaN;
    return agg === "sum" ? sum : agg === "avg" ? sum / n : agg === "min" ? min : max;
}
/** Trigger a file download in the browser. */
export function download(filename, content, mime) {
    const url = URL.createObjectURL(new Blob([content], { type: mime + ";charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/**
 * Default theme. Override any --hg-* variable on an ancestor to restyle.
 */
export const gridCss = `
.hg{--hg-bg:#0e1218;--hg-bg2:#131821;--hg-head:#0e1218;--hg-line:#1d2430;--hg-line2:#151b24;--hg-fg:#e6ebf2;--hg-fg2:#a3adbd;--hg-muted:#677285;
--hg-accent:#6d8cff;--hg-up:#22c55e;--hg-down:#f43f5e;--hg-up-bg:rgba(34,197,94,.14);--hg-down-bg:rgba(244,63,94,.14);--hg-up-flash:rgba(34,197,94,.10);--hg-down-flash:rgba(244,63,94,.10);
--hg-sel:rgba(109,140,255,.14);--hg-range:rgba(109,140,255,.18);--hg-mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
position:relative;display:flex;flex-direction:column;min-height:0;background:var(--hg-bg);color:var(--hg-fg);font-size:13.5px}
.hg-scroll{position:relative;flex:1;min-height:0;overflow:auto;outline:none;overscroll-behavior:contain}
.hg-head{position:sticky;top:0;z-index:3;display:flex;background:var(--hg-head);border-bottom:1px solid var(--hg-line);min-width:100%}
.hg-hcell{position:relative;flex:none;display:flex;align-items:center;gap:6px;height:40px;padding:0 10px 0 16px;color:var(--hg-muted);font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;cursor:pointer;user-select:none;background:var(--hg-head);white-space:nowrap}
.hg-hcell:hover{color:var(--hg-fg)}.hg-hcell.hg-right{justify-content:flex-end}
.hg-hcell.hg-right .hg-hlabel{order:2}.hg-hcell.hg-right .hg-filter-dot{order:1}.hg-hcell.hg-right .hg-sort{order:3}.hg-hcell.hg-right .hg-hmenu{right:auto;left:4px}
.hg-hlabel{overflow:hidden;text-overflow:ellipsis}
.hg-hcell[aria-sort]{color:var(--hg-accent)}.hg-sort{font-size:11px;min-width:8px}
.hg-filter-dot{display:none;width:6px;height:6px;border-radius:50%;background:var(--hg-accent)}.hg-filtered .hg-filter-dot{display:inline-block}
.hg-hmenu{position:absolute;right:8px;top:50%;transform:translateY(-50%);z-index:2;border:0;background:var(--hg-head);color:inherit;font-size:15px;line-height:1;padding:3px 5px;border-radius:5px;cursor:pointer;opacity:0;transition:opacity .15s}
.hg-hcell:hover .hg-hmenu{opacity:.8}.hg-hmenu:hover{background:var(--hg-bg2);opacity:1}
.hg-resize{position:absolute;right:0;top:8px;bottom:8px;width:7px;cursor:col-resize;border-right:2px solid transparent}
.hg-resize:hover{border-right-color:var(--hg-accent)}
.hg-dragging{opacity:.4}.hg-dropbefore{box-shadow:inset 2px 0 0 var(--hg-accent)}
.hg-canvas{position:relative;min-width:100%;user-select:none;-webkit-user-select:none}
.hg-row{position:absolute;left:0;top:0;display:flex;height:var(--hg-row-h);border-bottom:1px solid var(--hg-line2);background:var(--hg-bg);contain:layout style}
.hg-row:hover,.hg-row:hover .hg-pin{background:var(--hg-bg2)}
.hg-cell{position:relative;flex:none;display:flex;align-items:center;padding:0 16px;overflow:hidden;white-space:nowrap;transition:color .45s ease-out,background-color .45s ease-out}
.hg-cell.hg-right{justify-content:flex-end}.hg-cell.hg-center{justify-content:center}
.hg-num{font-family:var(--hg-mono);font-variant-numeric:tabular-nums}
.hg-pin{position:sticky;z-index:1;background:var(--hg-bg)}.hg-hcell.hg-pin{z-index:4}
.hg-pin-last{box-shadow:6px 0 8px -6px rgba(0,0,0,.45);border-right:1px solid var(--hg-line)}
.hg-cell[data-tick]{transition:none}
.hg-cell[data-tick="up"]{color:var(--hg-up);background-color:var(--hg-up-flash)}
.hg-cell[data-tick="down"]{color:var(--hg-down);background-color:var(--hg-down-flash)}
.hg-v{position:relative;z-index:1;overflow:hidden;text-overflow:ellipsis}
.hg-pill{display:inline-block;min-width:78px;padding:3px 9px;border-radius:7px;text-align:right;font-weight:600;font-size:12.5px;background:var(--hg-line2);color:var(--hg-fg2)}
.hg-pill[data-sign=pos]{background:var(--hg-up-bg);color:var(--hg-up)}.hg-pill[data-sign=neg]{background:var(--hg-down-bg);color:var(--hg-down)}
.hg-bar{position:absolute;right:8px;left:8px;top:22%;bottom:22%;border-radius:5px;background:linear-gradient(90deg,transparent,rgba(109,140,255,.22));transform-origin:right;transform:scaleX(0);transition:transform .3s ease-out}
.hg-row.hg-selected,.hg-row.hg-selected .hg-pin{background:var(--hg-sel)}
.hg-row.hg-focus{box-shadow:inset 2px 0 0 var(--hg-accent)}
.hg-row.hg-pinned-row{background:color-mix(in srgb,var(--hg-accent) 6%,var(--hg-bg))}
.hg-row.hg-pinned-row .hg-cell:first-child::before{content:"";position:absolute;left:5px;top:50%;width:5px;height:5px;margin-top:-2.5px;border-radius:50%;background:var(--hg-accent)}
.hg-cell.hg-inrange{background:var(--hg-range)!important;box-shadow:inset 0 0 0 .5px rgba(109,140,255,.35)}
.hg-row.hg-group,.hg-row.hg-group .hg-pin{background:var(--hg-bg2);cursor:pointer;font-weight:600}
.hg-glabel{display:flex;align-items:center;gap:8px;font-family:inherit}.hg-caret{color:var(--hg-muted);width:10px}
.hg-gcount{font-size:11px;font-weight:600;color:var(--hg-muted);background:var(--hg-line2);padding:1px 7px;border-radius:999px}
.hg-spark{display:block}
.hg-status{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:9px 16px;border-top:1px solid var(--hg-line);color:var(--hg-muted);font-size:12px}
.hg-status b{color:var(--hg-fg2);font-weight:600}.hg-paused{color:#f59e0b;font-weight:600}
.hg-menu{min-width:200px;padding:5px;border-radius:11px;background:var(--hg-bg2);border:1px solid var(--hg-line);box-shadow:0 18px 40px -12px rgba(0,0,0,.55);font-size:13px;color:var(--hg-fg)}
.hg-floating{position:fixed;z-index:1000}
.hg-mi{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:0;border-radius:7px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.hg-mi:hover:not(:disabled){background:var(--hg-line)}.hg-mi:disabled{opacity:.4;cursor:default}
.hg-check{width:14px;color:var(--hg-accent);font-size:12px}.hg-ml{flex:1}.hg-mh{color:var(--hg-muted);font-size:11.5px}
.hg-sep{height:1px;margin:5px 4px;background:var(--hg-line)}
.hg-filterbox{display:flex;flex-direction:column;gap:8px;padding:12px;width:250px}
.hg-ftitle{font-weight:600;font-size:12.5px}
.hg-in{height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--hg-line);background:var(--hg-bg);color:var(--hg-fg);font:inherit;outline:none}
.hg-in:focus{border-color:var(--hg-accent)}
.hg-flist{max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:2px}
.hg-flist label{display:flex;gap:8px;align-items:center;padding:4px 4px;border-radius:6px;cursor:pointer}.hg-flist label:hover{background:var(--hg-line2)}
.hg-factions{display:flex;gap:6px;align-items:center}.hg-factions span{flex:1}
.hg-factions button{height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--hg-line);background:var(--hg-bg);color:var(--hg-fg2);font:inherit;font-size:12.5px;cursor:pointer}
.hg-factions .hg-primary{background:var(--hg-accent);border-color:var(--hg-accent);color:#fff}
.hg-toast{position:absolute;left:50%;bottom:48px;transform:translateX(-50%);padding:8px 14px;border-radius:9px;background:var(--hg-fg);color:var(--hg-bg);font-size:12.5px;font-weight:600;z-index:20;animation:hg-in .2s ease-out}
@keyframes hg-in{from{opacity:0;transform:translate(-50%,6px)}}
`;
export function injectGridStyles() {
    if (typeof document === "undefined" || document.getElementById("hypertick-grid-css"))
        return;
    const s = document.createElement("style");
    s.id = "hypertick-grid-css";
    s.textContent = gridCss;
    document.head.prepend(s);
}
export function createGrid(root, opts) {
    return new HyperGrid(root, opts);
}
