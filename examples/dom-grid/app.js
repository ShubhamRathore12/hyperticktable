import { TickStore, OrderBook, every } from "../../dist/index.js";
import { attachWorker } from "../../dist/worker.js";
import { bindTick, fixed, percent, compact, reorderChildren } from "../../dist/dom.js";
import { HyperGrid } from "../../dist/grid.js";
import { toXLSX, downloadBytes } from "../../dist/xlsx.js";
import { CANDLE_STRIDE } from "../../dist/candles.js";

// =====================================================================
// Data
// =====================================================================
const N = 3000;
const FIELDS = ["bid", "ask", "last", "chg", "volume", "high", "low"];
const FI = Object.fromEntries(FIELDS.map((f, i) => [f, i]));
const store = new TickStore({ fields: FIELDS, capacity: N });
for (let i = 0; i < N; i++) store.id("SYM" + i); // store id === i
const val = (id, f) => store.data[id * store.stride + FI[f]];

const SECTORS = ["Technology", "Financials", "Healthcare", "Energy", "Consumer", "Industrials", "Materials", "Utilities", "Communication", "Real Estate"];
const SUFFIX = {
  Technology: ["Systems", "Semis", "Software", "Networks", "Digital"], Financials: ["Capital", "Bancorp", "Holdings", "Financial"],
  Healthcare: ["Bio", "Therapeutics", "Health", "Medical"], Energy: ["Energy", "Petroleum", "Power", "Renewables"],
  Consumer: ["Foods", "Brands", "Retail", "Apparel"], Industrials: ["Motors", "Logistics", "Aerospace", "Industries"],
  Materials: ["Materials", "Chemicals", "Metals", "Mining"], Utilities: ["Utilities", "Electric", "Water"],
  Communication: ["Media", "Telecom", "Interactive"], "Real Estate": ["Realty", "Properties", "REIT"],
};
const WORDS = ["Apex", "Nova", "Quantum", "Helix", "Vertex", "Orbit", "Summit", "Pioneer", "Atlas", "Zenith", "Cobalt", "Lumen", "Stellar", "Crest", "Vector", "Aurora", "Harbor", "Titan", "Echo", "Polar", "Granite", "Beacon", "Solace", "Meridian"];
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const used = new Set();
const meta = Array.from({ length: N }, (_, i) => {
  let t;
  do { t = Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(rnd() * 26)]).join(""); } while (used.has(t));
  used.add(t);
  const sector = SECTORS[(i * 7 + 3) % SECTORS.length]; // matches feed.worker.js
  const sfx = SUFFIX[sector];
  return { t, sector, name: WORDS[Math.floor(rnd() * WORDS.length)] + " " + sfx[Math.floor(rnd() * sfx.length)], hue: Math.floor(rnd() * 360) };
});
const byTicker = new Map(meta.map((m, i) => [m.t, i]));
const idOf = (ticker) => (ticker ? byTicker.get(String(ticker).toUpperCase().replace(/[^A-Z]/g, "")) : undefined);
const avatar = (m, size = "") => `<div class="av ${size}" style="background:linear-gradient(135deg,hsl(${m.hue} 70% 55%),hsl(${(m.hue + 40) % 360} 70% 42%))">${m.t.slice(0, 2)}</div>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ---- 60s price history per symbol (for sparklines + AI context)
const HIST = 60;
const hist = new Float32Array(N * HIST).fill(NaN);
let histHead = 0, histCount = 0;
const scratch = new Float32Array(HIST);
function series(id) {
  let n = 0;
  for (let k = histCount - 1; k >= 0; k--) {
    const v = hist[id * HIST + ((histHead - 1 - k + HIST * 2) % HIST)];
    if (v === v) scratch[n++] = v;
  }
  return n > 1 ? scratch.subarray(0, n) : null;
}

// ---- statistical signal detector (volume spikes, breakouts) — runs locally every second
const prevVol = new Float64Array(N).fill(NaN), prevLast = new Float64Array(N).fill(NaN);
const vMean = new Float64Array(N), vVar = new Float64Array(N), rVar = new Float64Array(N).fill(1e-6), samples = new Uint16Array(N);
const signal = Array(N).fill(""), signalUntil = new Float64Array(N);
let maxVolume = 1;

function sample() {
  const now = performance.now();
  maxVolume = 1;
  let adv = 0, dec = 0, active = 0;
  for (let id = 0; id < N; id++) {
    const last = val(id, "last"), vol = val(id, "volume"), chg = val(id, "chg");
    hist[id * HIST + histHead] = last;
    if (vol > maxVolume) maxVolume = vol;
    if (chg > 0) adv++; else if (chg < 0) dec++;
    if (prevVol[id] === prevVol[id] && last === last) {
      const dv = vol - prevVol[id];
      const ret = Math.log(last / prevLast[id]);
      if (samples[id] > 8) {
        const vz = (dv - vMean[id]) / Math.sqrt(vVar[id] + 1);
        const rz = ret / Math.sqrt(rVar[id]);
        if (vz > 4 && dv > 3 * vMean[id]) { signal[id] = `⚡ Vol ×${(dv / Math.max(1, vMean[id])).toFixed(1)}`; signalUntil[id] = now + 20000; }
        if (rz > 4) { signal[id] = "▲ Breakout"; signalUntil[id] = now + 20000; }
        if (rz < -4) { signal[id] = "▼ Breakdown"; signalUntil[id] = now + 20000; }
      }
      vVar[id] = 0.9 * vVar[id] + 0.1 * (dv - vMean[id]) ** 2;
      vMean[id] = 0.9 * vMean[id] + 0.1 * dv;
      rVar[id] = 0.9 * rVar[id] + 0.1 * Math.max(ret * ret, 1e-10);
      samples[id]++;
    }
    if (signal[id] && signalUntil[id] < now) signal[id] = "";
    if (signal[id]) active++;
    prevVol[id] = vol; prevLast[id] = last;
  }
  histHead = (histHead + 1) % HIST;
  histCount = Math.min(HIST, histCount + 1);
  $("adv").textContent = adv.toLocaleString();
  $("dec").textContent = dec.toLocaleString();
  $("advBar").style.width = (adv + dec ? (adv / (adv + dec)) * 100 : 50) + "%";
  $("sigCount").textContent = active;
}

// =====================================================================
// Grid
// =====================================================================
const $ = (id) => document.getElementById(id);
const price = fixed(2);
const COLUMNS = [
  { key: "symbol", header: "Symbol", width: 210, pinned: true, text: (id) => meta[id].t,
    render: (id, cell) => { const m = meta[id]; cell.innerHTML = `<div class="sym">${avatar(m)}<div style="min-width:0"><b>${m.t}</b><small>${esc(m.name)}</small></div></div>`; } },
  { key: "sector", header: "Sector", width: 130, text: (id) => meta[id].sector, className: "c-sector" },
  { key: "bid", header: "Bid", field: "bid", format: price, width: 100, className: "dim" },
  { key: "ask", header: "Ask", field: "ask", format: price, width: 100, className: "dim" },
  { key: "last", header: "Last", field: "last", format: price, width: 106 },
  { key: "chg", header: "Chg %", field: "chg", format: percent, kind: "pill", width: 116, agg: "avg" },
  { key: "spread", header: "Spread", value: (id) => ((val(id, "ask") - val(id, "bid")) / val(id, "last")) * 1e4, format: (v) => v.toFixed(1) + " bp", width: 108, flash: false, className: "dim" },
  { key: "high", header: "High", field: "high", format: price, width: 100, flash: false, className: "dim", hidden: true },
  { key: "low", header: "Low", field: "low", format: price, width: 100, flash: false, className: "dim", hidden: true },
  { key: "range", header: "Range", value: (id) => { const h = val(id, "high"), l = val(id, "low"); return h > l ? ((val(id, "last") - l) / (h - l)) * 100 : NaN; }, format: (v) => v.toFixed(0) + "%", kind: "bar", barMax: () => 100, width: 104, flash: false },
  { key: "volume", header: "Volume", field: "volume", format: compact, kind: "bar", barMax: () => maxVolume, width: 116, agg: "sum", flash: false },
  { key: "trend", header: "Trend", kind: "spark", spark: series, width: 130, sortable: false, filterable: false },
  { key: "signal", header: "Signal", text: (id) => signal[id], width: 140, className: "c-signal" },
];

let selectedId = -1;
let view = "grid", cardsBuilt = false, heatBuilt = false;
const grid = new HyperGrid($("gridView"), {
  store,
  columns: COLUMNS,
  rowHeight: 44,
  refreshMs: 1000,
  rowLabel: (id) => meta[id].t,
  onRowActivate: (id) => selectSymbol(id),
  onSelectionChange: (ids) => { if (ids.length === 1) selectSymbol(ids[0], false); },
  onModelChange: () => syncSideViews(),
  onStateChange: (s) => { try { localStorage.setItem("ht-layout", JSON.stringify(s)); } catch {} },
  contextMenu: (id, defaults) => [
    { label: `Ask AI about ${meta[id].t}`, hint: "AI", action: () => explainSymbol(id) },
    { label: "Show order book", action: () => selectSymbol(id) },
    { label: `Export ${meta[id].t} candles…`, hint: "xlsx", action: () => openExport(id) },
    { label: `Set price alert…`, action: () => { $("alSym").value = meta[id].t; $("alPx").value = val(id, "last").toFixed(2); $("alPx").focus(); } },
    { separator: true },
    ...defaults,
  ],
});
grid.setSort([{ key: "chg", dir: -1 }]);
try {
  const saved = JSON.parse(localStorage.getItem("ht-layout") || "null");
  if (saved) { grid.setState(saved); $("q").value = saved.quick || ""; $("groupSel").value = saved.groupBy || ""; }
} catch {}

// =====================================================================
// Cards & heatmap: plain <div> views that follow the grid's filter + sort
// =====================================================================
const cardEls = [], cardBound = [];
const visibleCards = new Set();
const cardIO = new IntersectionObserver((entries) => {
  for (const e of entries) { const id = +e.target.dataset.id; if (e.isIntersecting) { visibleCards.add(id); drawCardSpark(id); } else visibleCards.delete(id); }
}, { root: $("cardsView") });

function buildCards() {
  const host = $("cardsView");
  let html = "";
  for (let id = 0; id < N; id++) {
    const m = meta[id];
    html += `<div class="tcard" data-id="${id}"><div class="row1">${avatar(m)}<div class="meta"><b>${m.t}</b><small>${esc(m.name)} · ${m.sector}</small></div></div>`
      + `<div class="px"><span class="last num"></span><span class="pill num"></span></div><canvas></canvas>`
      + `<div class="foot"><span>Vol <b class="vol num"></b></span><span class="sig"></span></div></div>`;
  }
  host.innerHTML = html;
  for (const el of host.children) { cardEls[+el.dataset.id] = el; cardIO.observe(el); }
  cardsBuilt = true;
}
function bindCards(on) {
  cardBound.splice(0).forEach((off) => off());
  if (!on) return;
  for (let id = 0; id < N; id++) {
    const el = cardEls[id];
    cardBound.push(
      bindTick(el.querySelector(".last"), store, id, "last", { format: price }),
      bindTick(el.querySelector(".pill"), store, id, "chg", { format: percent, sign: true, flash: false }),
      bindTick(el.querySelector(".vol"), store, id, "volume", { format: compact, flash: false }),
    );
  }
}
function drawCardSpark(id) {
  const cv = cardEls[id]?.querySelector("canvas");
  const s = series(id);
  if (!cv) return;
  const w = cv.clientWidth || 190, h = 34, dpr = Math.min(2, devicePixelRatio || 1);
  if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!s) return;
  let lo = Infinity, hi = -Infinity;
  for (const v of s) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const up = s[s.length - 1] >= s[0], col = getComputedStyle(document.documentElement).getPropertyValue(up ? "--up" : "--down");
  const pts = [...s].map((v, i) => [(i / (s.length - 1)) * (w - 2) + 1, h - 3 - ((v - lo) / (hi - lo || 1)) * (h - 6)]);
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, col.trim() + "40"); grad.addColorStop(1, col.trim() + "00");
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke();
}

const tiles = [], tileBucket = new Int8Array(N).fill(-1), tileChg = [];
const sectorHead = {};
const bucket = (c) => (c !== c ? 5 : c <= -3 ? 0 : c <= -2 ? 1 : c <= -1 ? 2 : c <= -0.5 ? 3 : c < -0.05 ? 4 : c <= 0.05 ? 5 : c < 0.5 ? 6 : c < 1 ? 7 : c < 2 ? 8 : c < 3 ? 9 : 10);
function buildHeat() {
  const host = $("heatView");
  host.innerHTML = "";
  for (const s of SECTORS) {
    const ids = meta.map((m, i) => (m.sector === s ? i : -1)).filter((i) => i >= 0).sort((a, b) => val(b, "volume") - val(a, "volume"));
    const sec = document.createElement("div");
    sec.className = "hsec";
    sec.innerHTML = `<h3>${s}<span class="pill num"></span><span class="muted">${ids.length} symbols</span></h3><div class="htiles"></div>`;
    sectorHead[s] = { pill: sec.querySelector(".pill"), ids };
    const wrap = sec.querySelector(".htiles");
    ids.forEach((id, rank) => {
      const t = document.createElement("div");
      t.className = "tile" + (rank < 4 ? " lg" : rank < 16 ? " md" : "");
      t.dataset.id = id;
      t.innerHTML = `<b>${meta[id].t}</b><span></span>`;
      tiles[id] = t; tileChg[id] = t.lastChild;
      wrap.appendChild(t);
      paintTile(id);
    });
    host.appendChild(sec);
  }
  heatBuilt = true;
  paintSectorHeads();
}
function paintTile(id) {
  const c = val(id, "chg");
  const b = bucket(c);
  if (b !== tileBucket[id]) { tileBucket[id] = b; tiles[id].className = tiles[id].className.replace(/ h\d+/, "") + " h" + b; }
  tileChg[id].textContent = c === c ? percent(c) : "";
}
function paintSectorHeads() {
  for (const s of SECTORS) {
    const { pill, ids } = sectorHead[s];
    let sum = 0, n = 0;
    for (const id of ids) { const c = val(id, "chg"); if (c === c) { sum += c; n++; } }
    const avg = n ? sum / n : 0;
    pill.textContent = percent(avg);
    pill.dataset.sign = avg > 0 ? "pos" : avg < 0 ? "neg" : "zero";
  }
}
store.subscribeBatch((ids, n) => {
  if (view !== "heatmap" || !heatBuilt || grid.isPaused()) return;
  for (let i = 0; i < n; i++) paintTile(ids[i]);
});

function syncSideViews() {
  if (view === "cards" && cardsBuilt) {
    const shown = grid.getDisplayIds();
    const set = new Set(shown);
    const order = [...shown];
    for (let id = 0; id < N; id++) if (!set.has(id)) order.push(id);
    reorderChildren($("cardsView"), cardEls, order);
    for (let id = 0; id < N; id++) cardEls[id].hidden = !set.has(id);
  }
  if (view === "heatmap" && heatBuilt) {
    const set = new Set(grid.getFilteredIds());
    for (let id = 0; id < N; id++) tiles[id].classList.toggle("hidden", !set.has(id));
  }
}

function setView(v) {
  if (!["grid", "cards", "heatmap"].includes(v)) return;
  view = v;
  $("gridView").hidden = v !== "grid";
  $("cardsView").hidden = v !== "cards";
  $("heatView").hidden = v !== "heatmap";
  document.querySelectorAll("#views button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === v)));
  if (v === "cards") { if (!cardsBuilt) buildCards(); bindCards(true); } else if (cardsBuilt) bindCards(false);
  if (v === "heatmap") { if (!heatBuilt) buildHeat(); for (let id = 0; id < N; id++) paintTile(id); paintSectorHeads(); }
  syncSideViews();
}
for (const host of [$("cardsView"), $("heatView")]) {
  host.addEventListener("click", (e) => { const el = e.target.closest("[data-id]"); if (el) selectSymbol(+el.dataset.id); });
}

// =====================================================================
// Order book (simulated depth around the live price)
// =====================================================================
const book = new OrderBook({ maxDepth: 60 });
const sizes = new Map();
const LEVELS = 10;
let quoteOffs = [];
const ladder = $("ladder");
ladder.innerHTML = `<div class="lhead"><span>Price</span><span>Size</span><span>Total</span></div>`
  + Array.from({ length: LEVELS }, () => `<div class="lrow l-ask"><i></i><span></span><span></span><span></span></div>`).join("")
  + `<div class="lspread" id="lspread">–</div>`
  + Array.from({ length: LEVELS }, () => `<div class="lrow l-bid"><i></i><span></span><span></span><span></span></div>`).join("");
const askRows = [...ladder.querySelectorAll(".lrow.l-ask")].reverse(), bidRows = [...ladder.querySelectorAll(".lrow.l-bid")];
ladder.hidden = true;

function tickSize(p) { return p >= 100 ? 0.05 : 0.01; }
function rebuildBook() {
  if (selectedId < 0) return;
  const mid = val(selectedId, "last");
  if (mid !== mid) return;
  const t = tickSize(mid);
  const bestBid = Math.floor(mid / t) * t, bestAsk = bestBid + t;
  const lvl = (p) => { const k = p.toFixed(2); let s = sizes.get(k); if (s === undefined || Math.random() < 0.15) { s = Math.round((50 + Math.random() * 900) * (Math.random() < 0.06 ? 6 : 1)); sizes.set(k, s); } return [+k, s]; };
  const bids = [], asks = [];
  for (let i = 0; i < 30; i++) { bids.push(lvl(bestBid - i * t)); asks.push(lvl(bestAsk + i * t)); }
  book.snapshot(bids, asks);
}
const fmtSize = (v) => (v >= 1e4 ? (v / 1e3).toFixed(1) + "K" : String(v));
book.subscribe(() => {
  const bids = book.levels("bid", LEVELS), asks = book.levels("ask", LEVELS);
  const max = Math.max(bids.at(-1)?.total ?? 1, asks.at(-1)?.total ?? 1);
  const paint = (rows, lv) => rows.forEach((r, i) => {
    const l = lv[i], s = r.children;
    s[1].textContent = l ? l.price.toFixed(2) : ""; s[2].textContent = l ? fmtSize(l.size) : ""; s[3].textContent = l ? fmtSize(l.total) : "";
    s[0].style.width = l ? (l.total / max) * 100 + "%" : "0";
  });
  paint(askRows, asks); paint(bidRows, bids);
  $("lspread").textContent = `Spread ${book.spread.toFixed(2)} · Mid ${book.mid.toFixed(2)}`;
});
let bookTimer = setInterval(rebuildBook, 120);

function selectSymbol(id, scroll = true) {
  if (id === undefined || id < 0) return;
  selectedId = id;
  sizes.clear();
  const m = meta[id];
  quoteOffs.forEach((f) => f());
  $("quote").innerHTML = `<div class="qsym">${avatar(m)}<div><b>${m.t}</b><div class="muted">${esc(m.name)} · ${m.sector}</div></div></div>`
    + `<div><div class="qlast num"></div><div style="text-align:right"><span class="pill num qchg"></span></div></div>`
    + `<div class="qmeta"><span>Bid <b class="qbid"></b></span><span>Ask <b class="qask"></b></span><span>H <b class="qh"></b></span><span>L <b class="ql"></b></span><span>Vol <b class="qv"></b></span></div>`
    + `<div class="qbtns"><button class="btn" id="qAlert">Alert</button><button class="btn" id="qPin">${grid.isRowPinned(id) ? "Unpin" : "Pin"}</button><button class="btn" id="qAI">Ask AI</button><button class="btn" id="qExport" title="Export candle data to Excel">Export</button></div>`;
  const q = (s) => $("quote").querySelector(s);
  quoteOffs = [
    bindTick(q(".qlast"), store, id, "last", { format: price }),
    bindTick(q(".qchg"), store, id, "chg", { format: percent, sign: true, flash: false }),
    bindTick(q(".qbid"), store, id, "bid", { format: price, flash: false }),
    bindTick(q(".qask"), store, id, "ask", { format: price, flash: false }),
    bindTick(q(".qh"), store, id, "high", { format: price, flash: false }),
    bindTick(q(".ql"), store, id, "low", { format: price, flash: false }),
    bindTick(q(".qv"), store, id, "volume", { format: compact, flash: false }),
  ];
  q("#qAlert").onclick = () => { $("alSym").value = m.t; $("alPx").value = val(id, "last").toFixed(2); $("alPx").focus(); };
  q("#qPin").onclick = (e) => { const p = !grid.isRowPinned(id); grid.pinRow(id, p); e.target.textContent = p ? "Unpin" : "Pin"; };
  q("#qAI").onclick = () => explainSymbol(id);
  q("#qExport").onclick = () => openExport(id);
  trackScript(id);
  $("depthHint").textContent = "live";
  ladder.hidden = false;
  $("explainBtn").disabled = false;
  $("explainBtn").textContent = `Explain ${m.t}`;
  document.querySelectorAll(".tcard.sel,.tile.sel").forEach((x) => x.classList.remove("sel"));
  cardEls[id]?.classList.add("sel");
  tiles[id]?.classList.add("sel");
  if (scroll && view === "grid") grid.scrollToId(id);
  rebuildBook();
}
$("quote").innerHTML = `<div class="empty">Click any row, card or tile to see live depth.</div>`;

// =====================================================================
// Alerts
// =====================================================================
let alerts = [];
try { alerts = JSON.parse(localStorage.getItem("ht-alerts") || "[]"); } catch {}
const alertOffs = new Map();
function saveAlerts() { try { localStorage.setItem("ht-alerts", JSON.stringify(alerts)); } catch {} renderAlerts(); }
function armAlert(a) {
  const id = idOf(a.t);
  if (id === undefined || a.hit) return;
  let side = Math.sign(val(id, "last") - a.px);
  alertOffs.set(a.key, store.subscribe(id, () => {
    const now = Math.sign(val(id, "last") - a.px);
    const crossed = a.op === "above" ? side <= 0 && now > 0 : side >= 0 && now < 0;
    if (side === 0 || side !== side) side = now;
    if (!crossed) { side = now; return; }
    a.hit = Date.now();
    alertOffs.get(a.key)?.(); alertOffs.delete(a.key);
    toast(`🔔 <b>${a.t}</b> crossed ${a.op} <b>${a.px}</b> — now ${price(val(id, "last"))}`, "warn", 6000);
    saveAlerts();
  }));
}
function addAlert(t, op, px) {
  const id = idOf(t);
  if (id === undefined || !(px > 0)) { toast(`Unknown ticker or price: <b>${esc(t)}</b>`, "warn"); return false; }
  const a = { key: Math.random().toString(36).slice(2), t: meta[id].t, op, px: +(+px).toFixed(2), hit: 0 };
  alerts.unshift(a); armAlert(a); saveAlerts();
  toast(`Alert set: <b>${a.t}</b> ${op} ${a.px}`);
  return true;
}
function renderAlerts() {
  $("alertCount").textContent = alerts.length;
  $("alerts").innerHTML = alerts.length
    ? alerts.map((a) => `<li class="${a.hit ? "hit" : ""}" data-k="${a.key}"><span class="a-txt"><b>${a.t}</b> ${a.op} <span class="num">${a.px}</span></span><span class="a-st">${a.hit ? "triggered " + new Date(a.hit).toLocaleTimeString() : "watching"}</span><button title="Remove">×</button></li>`).join("")
    : `<li class="muted" style="justify-content:center">No alerts yet</li>`;
}
$("alerts").onclick = (e) => {
  const li = e.target.closest("li[data-k]");
  if (!li || e.target.tagName !== "BUTTON") return;
  alertOffs.get(li.dataset.k)?.(); alertOffs.delete(li.dataset.k);
  alerts = alerts.filter((a) => a.key !== li.dataset.k); saveAlerts();
};
$("alertForm").onsubmit = (e) => {
  e.preventDefault();
  if (addAlert($("alSym").value, $("alOp").value, parseFloat($("alPx").value))) $("alPx").value = "";
};
alerts.forEach(armAlert);
renderAlerts();

// =====================================================================
// AI copilot (Claude via the demo server) + offline command parser
// =====================================================================
let aiOnline = false;
function setAIStatus(s) {
  aiOnline = !!s.ok;
  $("aiState").className = "ai-state " + (aiOnline ? "on" : "off");
  $("aiState").textContent = aiOnline ? "AI" : "AI offline";
  $("aiState").title = aiOnline ? `Connected: ${s.model}` : s.reason;
  $("aiModel").textContent = aiOnline ? s.model : "offline";
  if (!aiOnline) {
    $("aiOut").innerHTML = `<p><b>AI is offline.</b> ${esc(s.reason || "")}</p><p class="muted">The command bar still works with a built-in offline parser (sort, filter, group, sectors, views, alerts, pin, export candles).</p>`;
    $("briefBtn").disabled = true; $("aiQ").disabled = true;
  }
}
// The AI endpoints live on the Node demo server; static hosting (e.g. GitHub Pages) has none.
fetch("/api/ai/status")
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
  .then(setAIStatus)
  .catch(() => setAIStatus({ ok: false, reason: "This is the static build, so there's no AI server. Run it locally with `npm run demo` and ANTHROPIC_API_KEY to enable AI." }));

function columnsContext() {
  return grid.getColumns().map((c) => ({ key: c.key, header: c.header, type: c.text ? "text" : c.kind === "spark" ? "sparkline" : "number", hidden: c.hidden }));
}

function runActions(actions) {
  const sorts = [];
  const cols = new Set(grid.getColumns().map((c) => c.key));
  for (const a of actions) {
    const col = a.column && cols.has(a.column) ? a.column : null;
    switch (a.type) {
      case "filter":
        if (!col) break;
        if (a.values?.length) {
          const opts = col === "sector" ? SECTORS : null;
          const vals = opts ? a.values.map((v) => opts.find((o) => o.toLowerCase() === String(v).toLowerCase())).filter(Boolean) : a.values;
          grid.setFilter(col, { type: "set", values: vals });
        } else if (a.op && a.value != null) grid.setFilter(col, { type: "number", op: a.op, value: a.value, value2: a.value2 ?? undefined });
        break;
      case "clear_filters": grid.clearFilters(); $("q").value = ""; break;
      case "sort": if (col) sorts.push({ key: col, dir: a.direction === "asc" ? 1 : -1 }); break;
      case "group": if (col) { grid.setGroupBy(col); $("groupSel").value = col; } break;
      case "ungroup": grid.setGroupBy(null); $("groupSel").value = ""; break;
      case "show_columns": case "hide_columns":
        (a.values || []).filter((k) => cols.has(k)).forEach((k) => grid.setColumnVisible(k, a.type === "show_columns")); break;
      case "search": $("q").value = a.text || ""; grid.setQuickFilter(a.text || ""); break;
      case "alert": if (a.text && a.value) addAlert(a.text, a.op === "<" || a.op === "<=" ? "below" : "above", a.value); break;
      case "pin": (a.values || [a.text]).map(idOf).filter((x) => x !== undefined).forEach((id) => grid.pinRow(id, true)); break;
      case "select": { const ids = (a.values || [a.text]).map(idOf).filter((x) => x !== undefined); grid.select(ids); if (ids[0] !== undefined) selectSymbol(ids[0]); break; }
      case "view": setView(a.text); break;
      case "density": { const h = { compact: 34, comfortable: 44, spacious: 54 }[a.text]; if (h) setDensity(h); break; }
      case "pause": setPaused(true); break;
      case "resume": setPaused(false); break;
      case "update_interval": if (a.value != null) setUpdateInterval(a.value); break;
      case "export": a.text === "excel" ? grid.exportExcel("markets.xlsx") : grid.exportCSV("markets.csv"); break;
      case "explain": { const id = idOf(a.text); if (id !== undefined) explainSymbol(id); break; }
      case "export_candles": { const id = a.text ? idOf(a.text) : selectedId; if (id !== undefined && id >= 0) openExport(id, { tf: a.value ? a.value * 1000 : undefined, period: a.value2 ? a.value2 * 60_000 : undefined }); break; }
    }
  }
  if (sorts.length) grid.setSort(sorts);
}

/** Offline fallback: handles the common commands without an LLM. */
function localParse(q) {
  const s = q.toLowerCase();
  const actions = [];
  const colAlias = { volume: "volume", vol: "volume", change: "chg", chg: "chg", "%": "chg", price: "last", last: "last", spread: "spread", symbol: "symbol", ticker: "symbol", signal: "signal", bid: "bid", ask: "ask", sector: "sector" };
  if (/\b(reset|clear)\b/.test(s)) actions.push({ type: "clear_filters" });
  const secs = SECTORS.filter((x) => s.includes(x.toLowerCase()) || (x === "Technology" && /\btech\b/.test(s)));
  if (secs.length && !/group/.test(s)) actions.push({ type: "filter", column: "sector", values: secs });
  let m;
  if ((m = s.match(/(?:up|gain(?:ing)?|above|over|more than|>)\s*\+?(\d+(?:\.\d+)?)\s*%/))) actions.push({ type: "filter", column: "chg", op: ">", value: +m[1] });
  if ((m = s.match(/(?:down|los(?:ing|s)|below|under|less than|<)\s*-?(\d+(?:\.\d+)?)\s*%/))) actions.push({ type: "filter", column: "chg", op: "<", value: /down|los/.test(m[0]) ? -m[1] : +m[1] });
  if ((m = s.match(/sort(?:ed)? by (\w+)/)) && colAlias[m[1]]) actions.push({ type: "sort", column: colAlias[m[1]], direction: /asc|lowest|smallest/.test(s) ? "asc" : "desc" });
  else if (/gainers|best|top movers|leaders/.test(s)) actions.push({ type: "sort", column: "chg", direction: "desc" });
  else if (/losers|worst|laggards/.test(s)) actions.push({ type: "sort", column: "chg", direction: "asc" });
  else if (/most active|highest volume/.test(s)) actions.push({ type: "sort", column: "volume", direction: "desc" });
  if (/group(?:ed)? by sector/.test(s)) actions.push({ type: "group", column: "sector" });
  if (/ungroup|no group/.test(s)) actions.push({ type: "ungroup" });
  if (/signal|spike|breakout/.test(s) && !/sort/.test(s)) actions.push({ type: "sort", column: "signal", direction: "desc" });
  for (const v of ["heatmap", "cards", "grid"]) if (new RegExp(`\\b${v}\\b`).test(s) && /show|view|switch|open/.test(s)) actions.push({ type: "view", text: v });
  if ((m = s.match(/(?:update|refresh|repaint|tick)\w*\s+(?:every\s+|at\s+)?(\d+(?:\.\d+)?)\s*(ms|milli\w*|s|sec\w*)\b/))) actions.push({ type: "update_interval", value: /^m/.test(m[2]) ? +m[1] : +m[1] * 1000 });
  else if (/real[- ]?time|live updates|every frame/.test(s)) actions.push({ type: "update_interval", value: 0 });
  if (/\bpause\b/.test(s)) actions.push({ type: "pause" });
  if (/\bresume|unpause|play\b/.test(s)) actions.push({ type: "resume" });
  const ec = q.match(/export\s+(\d+)\s*(s|sec|m|min|h|hr)\w*\s+candles?(?:\s+(?:for|of)\s+(?!the\b|last\b)([A-Za-z]{2,5})\b)?(?:\s+(?:for\s+)?(?:the\s+)?last\s+(\d+)\s*(m|min|h|hr)\w*)?/i);
  if (ec) {
    const unit = { s: 1, sec: 1, m: 60, min: 60, h: 3600, hr: 3600 };
    actions.push({ type: "export_candles", text: ec[3] || null, value: +ec[1] * unit[ec[2].toLowerCase()], value2: ec[4] ? +ec[4] * (unit[ec[5].toLowerCase()] / 60) : null });
  } else if (/export|download/.test(s)) actions.push({ type: "export", text: /excel|xls/.test(s) ? "excel" : "csv" });
  if ((m = q.match(/alert\s+(?:me\s+)?(?:if|when\s+)?([A-Za-z]{2,5})\s+(?:goes\s+|crosses\s+|is\s+)?(above|over|below|under)\s+\$?(\d+(?:\.\d+)?)/i))) actions.push({ type: "alert", text: m[1], op: /above|over/i.test(m[2]) ? ">" : "<", value: +m[3] });
  if ((m = q.match(/\bpin\s+([A-Za-z ,]+)/i))) actions.push({ type: "pin", values: m[1].split(/[ ,]+/).filter((t) => idOf(t) !== undefined) });
  return { reply: actions.length ? `Done (offline parser): ${actions.map((a) => a.type).join(", ")}.` : "I couldn't parse that offline. Try “energy up more than 1% sorted by volume”, or set ANTHROPIC_API_KEY for full AI.", actions };
}

$("askForm").onsubmit = async (e) => {
  e.preventDefault();
  const prompt = $("ask").value.trim();
  if (!prompt) return;
  const form = $("askForm");
  form.classList.add("busy");
  let plan;
  try {
    if (aiOnline) {
      const r = await fetch("/api/ai/command", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, context: { columns: columnsContext(), sectors: SECTORS, view, sort: grid.getSort(), groupBy: grid.getGroupBy(), filters: grid.getFilters(), selected: selectedId >= 0 ? meta[selectedId].t : null } }),
      });
      plan = r.ok ? await r.json() : { ...localParse(prompt), reply: `AI error (${r.status}); used offline parser.` };
    } else plan = localParse(prompt);
    runActions(plan.actions || []);
    toast(`<b>AI</b> · ${esc(plan.reply)}`, "ai", 4500);
    logAI(prompt, plan.reply);
    $("ask").value = "";
  } catch (err) {
    toast(`AI request failed: ${esc(err.message)}`, "warn");
  } finally {
    form.classList.remove("busy");
  }
};

function logAI(q, a) {
  const out = $("aiOut");
  if (out.querySelector("p.muted") && !out.querySelector(".log")) out.innerHTML = "";
  out.insertAdjacentHTML("afterbegin", `<div class="log"><b>›</b> ${esc(q)}<br><span class="muted">${esc(a)}</span></div>`);
}

// ---- snapshots sent to the model (numbers only; no news)
const r2 = (v) => Math.round(v * 100) / 100;
function rowSnap(id) {
  return { ticker: meta[id].t, name: meta[id].name, sector: meta[id].sector, last: r2(val(id, "last")), chg_pct: r2(val(id, "chg")), volume: Math.round(val(id, "volume")), high: r2(val(id, "high")), low: r2(val(id, "low")), spread_bp: r2(((val(id, "ask") - val(id, "bid")) / val(id, "last")) * 1e4), signal: signal[id] || null };
}
function marketSnapshot() {
  const ids = [...Array(N).keys()].filter((id) => val(id, "chg") === val(id, "chg"));
  const byChg = ids.slice().sort((a, b) => val(b, "chg") - val(a, "chg"));
  const sectors = SECTORS.map((s) => {
    const m = ids.filter((id) => meta[id].sector === s);
    const avg = m.reduce((x, id) => x + val(id, "chg"), 0) / (m.length || 1);
    const up = m.filter((id) => val(id, "chg") > 0).length;
    return { sector: s, avg_chg_pct: r2(avg), advancers: up, decliners: m.length - up, volume: Math.round(m.reduce((x, id) => x + val(id, "volume"), 0)) };
  }).sort((a, b) => b.avg_chg_pct - a.avg_chg_pct);
  const adv = ids.filter((id) => val(id, "chg") > 0).length;
  return {
    note: "Simulated market; intraday since open.",
    breadth: { advancers: adv, decliners: ids.length - adv, avg_chg_pct: r2(ids.reduce((x, id) => x + val(id, "chg"), 0) / (ids.length || 1)) },
    sectors,
    top_gainers: byChg.slice(0, 8).map(rowSnap),
    top_losers: byChg.slice(-8).reverse().map(rowSnap),
    most_active: ids.slice().sort((a, b) => val(b, "volume") - val(a, "volume")).slice(0, 8).map(rowSnap),
    active_signals: ids.filter((id) => signal[id]).slice(0, 15).map(rowSnap),
    user_view: { sort: grid.getSort(), filters: grid.getFilters(), group_by: grid.getGroupBy() },
  };
}
function symbolSnapshot(id) {
  const s = meta[id].sector;
  const peers = [...Array(N).keys()].filter((x) => meta[x].sector === s && val(x, "chg") === val(x, "chg")).sort((a, b) => val(b, "chg") - val(a, "chg"));
  const path = series(id);
  return {
    note: "Simulated market; intraday since open.",
    symbol: rowSnap(id),
    last_60s_prices: path ? [...path].filter((_, i) => i % 3 === 0).map(r2) : [],
    sector_rank: `${peers.indexOf(id) + 1} of ${peers.length}`,
    sector_avg_chg_pct: r2(peers.reduce((x, p) => x + val(p, "chg"), 0) / (peers.length || 1)),
    sector_leaders: peers.slice(0, 3).map(rowSnap),
    market_breadth: marketSnapshot().breadth,
    order_book_top: selectedId === id ? { bids: book.levels("bid", 5).map((l) => [l.price, l.size]), asks: book.levels("ask", 5).map((l) => [l.price, l.size]) } : null,
  };
}

// ---- tiny markdown renderer for streamed answers
function md(src) {
  const lines = esc(src).split("\n");
  let html = "", inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|\W)_(.+?)_(?=\W|$)/g, "$1<em>$2</em>");
    const li = line.match(/^\s*[-*•]\s+(.*)/);
    if (li) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${li[1]}</li>`; continue; }
    if (inList) { html += "</ul>"; inList = false; }
    const h = line.match(/^(#{1,3})\s+(.*)/);
    if (h) html += `<h3>${h[2]}</h3>`;
    else if (line.trim()) html += `<p>${line}</p>`;
  }
  return html + (inList ? "</ul>" : "");
}

let aiAbort = null;
async function streamAI(kind, snapshot, question, title) {
  if (!aiOnline) { toast("AI is offline — set ANTHROPIC_API_KEY and restart the demo server.", "warn"); return; }
  aiAbort?.abort();
  aiAbort = new AbortController();
  const out = $("aiOut");
  out.innerHTML = `<div class="log"><b>›</b> ${esc(title)}</div><div class="ans"><span class="cursor"></span></div>`;
  const ans = out.querySelector(".ans");
  let text = "", queued = false;
  const paint = () => { queued = false; ans.innerHTML = md(text) + '<span class="cursor"></span>'; };
  try {
    const r = await fetch("/api/ai/stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, snapshot, question }), signal: aiAbort.signal });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || r.statusText); }
    const reader = r.body.getReader(), dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      if (!queued) { queued = true; requestAnimationFrame(paint); }
    }
    ans.innerHTML = md(text);
  } catch (err) {
    if (err.name !== "AbortError") ans.innerHTML = `<p class="muted">AI error: ${esc(err.message)}</p>`;
  }
}
function explainSymbol(id) {
  selectSymbol(id, false);
  streamAI("symbol", symbolSnapshot(id), "", `Explain ${meta[id].t} (${meta[id].name})`);
}
$("briefBtn").onclick = () => streamAI("brief", marketSnapshot(), "", "Market brief");
$("explainBtn").onclick = () => selectedId >= 0 && explainSymbol(selectedId);
$("aiAskForm").onsubmit = (e) => {
  e.preventDefault();
  const q = $("aiQ").value.trim();
  if (!q) return;
  $("aiQ").value = "";
  const id = selectedId >= 0 && q.toUpperCase().includes(meta[selectedId].t) ? selectedId : -1;
  if (id >= 0) streamAI("symbol", symbolSnapshot(id), q, q);
  else streamAI("brief", marketSnapshot(), q, q);
};

// =====================================================================
// Toolbar
// =====================================================================
function seg(id, onPick) {
  const el = $(id);
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    el.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    onPick(b.dataset);
  });
}
function setDensity(h) {
  grid.setRowHeight(h);
  document.querySelectorAll("#density button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.h === h)));
}
function setPaused(p) {
  grid.setPaused(p);
  $("pauseBtn").setAttribute("aria-pressed", String(p));
  $("pauseBtn").querySelector("span").textContent = p ? "Resume" : "Pause";
  $("liveBadge").classList.toggle("paused", p);
  paintLiveBadge();
}
seg("views", (d) => setView(d.view));
seg("density", (d) => setDensity(+d.h));
seg("resort", (d) => grid.setRefreshMs(+d.ms));
$("pauseBtn").onclick = () => setPaused(!grid.isPaused());
$("groupSel").onchange = (e) => grid.setGroupBy(e.target.value || null);
$("colsBtn").onclick = (e) => grid.openColumnChooser(e.currentTarget);
$("exportBtn").onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const n = grid.getSelected().length;
  const sym = selectedId >= 0 ? meta[selectedId].t : null;
  grid.openMenu(r.left, r.bottom + 6, [
    { label: sym ? `${sym} candles to Excel…` : "Candles to Excel… (select a row first)", hint: "OHLC", disabled: !sym, action: () => openExport(selectedId) },
    { separator: true },
    { label: n > 1 ? `Export ${n} selected rows (CSV)` : "Export view to CSV", action: () => grid.exportCSV("markets.csv") },
    { label: n > 1 ? `Export ${n} selected rows (Excel)` : "Export view to Excel", action: () => grid.exportExcel("markets.xlsx") },
    { separator: true },
    { label: "Copy to clipboard", hint: "⌘C", action: () => grid.copy() },
  ]);
};
$("resetBtn").onclick = () => { try { localStorage.removeItem("ht-layout"); } catch {} location.reload(); };
let qTimer;
$("q").oninput = (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => grid.setQuickFilter(e.target.value), 80); };

// theme
const applyTheme = (t) => { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; };
try { applyTheme(localStorage.getItem("ht-theme")); } catch {}
$("themeBtn").onclick = () => {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const cur = document.documentElement.dataset.theme || (dark ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem("ht-theme", next); } catch {}
  grid.redrawSparks();
};

// keyboard: "/" focuses the AI bar
addEventListener("keydown", (e) => {
  if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); $("ask").focus(); }
});

// toasts
function toast(html, kind = "", ms = 3200) {
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.innerHTML = html;
  $("toasts").appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// =====================================================================
// Feed + stats
// =====================================================================
const worker = new Worker(new URL("./feed.worker.js", import.meta.url), { type: "module" });
attachWorker(worker, store);
let ticks = 0;
worker.addEventListener("message", (e) => { if (e.data?.stat) ticks += e.data.stat; });
seg("rates", (d) => worker.postMessage({ rate: +d.rate }));

// =====================================================================
// Update interval: how often the UI repaints (user's choice, saved per browser).
// Writes still land instantly; every view just shows the latest value at this pace.
// =====================================================================
const UPDATE_PRESETS = [0, 100, 250, 500, 1000, 2000];
let updateMs = 0;
const fmtMs = (ms) => (ms === 0 ? "Live" : ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`);
function setUpdateInterval(ms, opts = {}) {
  ms = Math.round(+ms);
  if (!Number.isFinite(ms) || ms < 0) return;
  ms = ms <= 16 ? 0 : Math.min(ms, 60_000);
  updateMs = ms;
  const sched = every(ms);
  store.setSchedule(sched);
  book.setSchedule(sched);
  // ship worker batches no faster than the UI can use them (saves postMessage/CPU)
  worker.postMessage({ type: "flushMs", ms: ms ? Math.min(Math.max(16, ms / 2), 500) : 16 });
  clearInterval(bookTimer);
  bookTimer = setInterval(rebuildBook, Math.max(120, ms));
  // controls
  const preset = UPDATE_PRESETS.includes(ms);
  document.querySelectorAll("#updates button").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.ms === "custom" ? !preset : +b.dataset.ms === ms)));
  $("updCustom").hidden = preset && !opts.keepCustomOpen;
  $("updCustomBtn").textContent = preset ? "Custom" : fmtMs(ms);
  if (!preset) $("updMs").value = ms;
  paintLiveBadge();
  try { localStorage.setItem("ht-update-ms", String(ms)); } catch {}
  if (opts.announce) toast(ms ? `Prices now update every <b>${fmtMs(ms)}</b>` : "Prices update <b>live</b> (every frame)");
}
function paintLiveBadge() {
  const paused = grid.isPaused();
  $("liveBadge").innerHTML = `<i></i>${paused ? "Paused" : "Streaming"}${!paused && updateMs ? ` <span class="rate">· ${fmtMs(updateMs)}</span>` : ""}`;
}
$("updates").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.ms === "custom") {
    $("updCustom").hidden = false;
    $("updMs").value = updateMs || 750;
    $("updMs").focus();
    $("updMs").select();
    return;
  }
  setUpdateInterval(+b.dataset.ms, { announce: true });
});
$("updMs").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); setUpdateInterval($("updMs").value, { announce: true }); $("updMs").blur(); }
  if (e.key === "Escape") { $("updCustom").hidden = UPDATE_PRESETS.includes(updateMs); $("updMs").blur(); }
});
$("updMs").addEventListener("change", () => setUpdateInterval($("updMs").value, { announce: true }));
try { const saved = localStorage.getItem("ht-update-ms"); setUpdateInterval(saved === null ? 0 : +saved); } catch { setUpdateInterval(0); }

let patched = 0;
store.subscribeBatch((_, n) => { patched += n; });
let frames = 0, t0 = performance.now();
(function loop() { frames++; requestAnimationFrame(loop); })();
const fmtN = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(Math.round(n)));
setInterval(() => {
  const dt = (performance.now() - t0) / 1000;
  const f = frames / dt;
  $("fps").textContent = f.toFixed(0);
  $("fpsCard").className = "stat " + (f >= 55 ? "good" : "warn");
  $("tps").textContent = fmtN(ticks / dt);
  $("pps").textContent = fmtN((patched * FIELDS.length) / dt);
  frames = ticks = patched = 0; t0 = performance.now();
  sample();
  if (grid.isPaused()) return;
  grid.redrawSparks();
  if (view === "cards") visibleCards.forEach(drawCardSpark);
  if (view === "heatmap" && heatBuilt) paintSectorHeads();
}, 1000);

// select the top row once data arrives
const offFirst = store.subscribeBatch(() => { offFirst(); setTimeout(() => { grid.refresh(); const first = grid.getDisplayIds()[0]; if (first !== undefined && selectedId < 0) selectSymbol(first, false); }, 300); });

// expose for debugging / scripting from the console
// =====================================================================
// Candle export: broadcast data recorded in the feed worker → Excel (.xlsx)
// =====================================================================
const TF_LABEL = { 1000: "1s", 5000: "5s", 15000: "15s", 30000: "30s", 60000: "1m", 180000: "3m", 300000: "5m", 900000: "15m", 1800000: "30m", 3600000: "1h" };
const tzAlign = () => -new Date().getTimezoneOffset() * 60_000;
const alignDown = (t, tf) => t - ((((t + tzAlign()) % tf) + tf) % tf);
let reqSeq = 0;
const pendingReq = new Map();
worker.addEventListener("message", (e) => {
  if (e.data?.type === "candles") { pendingReq.get(e.data.req)?.(e.data); pendingReq.delete(e.data.req); }
});
function queryCandles(id, from, to, tf) {
  return new Promise((resolve) => {
    const req = ++reqSeq;
    pendingReq.set(req, resolve);
    worker.postMessage({ type: "candles", req, id, from, to, tf, align: tzAlign() });
  });
}
function trackScript(id) { worker.postMessage({ type: "track", id }); }

const ex = { id: -1, tf: 60_000, period: 1_800_000, data: null, seq: 0 };
const fmtTime = (t, tf) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: tf < 60_000 ? "2-digit" : undefined });
const fmtDT = (t) => new Date(t).toLocaleString([], { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const toLocalInput = (t) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 19); };
const pad = (n) => String(n).padStart(2, "0");
const stamp = (t, withDate, secs) => { const d = new Date(t); return (withDate ? `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_` : "") + `${pad(d.getHours())}${pad(d.getMinutes())}` + (secs ? pad(d.getSeconds()) : ""); };

function openExport(id, preset = {}) {
  if (id === undefined || id < 0) return;
  ex.id = id;
  if (preset.tf && TF_LABEL[preset.tf]) ex.tf = preset.tf;
  if (preset.period) ex.period = preset.period;
  trackScript(id);
  const m = meta[id];
  $("exAvatar").innerHTML = avatar(m);
  $("exTitle").textContent = `Export ${m.t} candles`;
  $("exSub").textContent = `${m.name} · ${m.sector} · broadcast data`;
  const now = Date.now();
  if (!$("exFrom").value) { $("exFrom").value = toLocalInput(now - 30 * 60_000); $("exTo").value = toLocalInput(now); }
  paintExportControls();
  const dlg = $("exportDlg");
  if (!dlg.open) dlg.showModal();
  refreshExport();
}

function paintExportControls() {
  document.querySelectorAll("#exTf button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.tf === ex.tf)));
  document.querySelectorAll("#exPeriod button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.p === String(ex.period))));
  $("exCustom").hidden = ex.period !== "custom";
}

/** Resolve the selected period to [from, to) aligned to the timeframe. */
function exportWindow() {
  const tf = ex.tf, now = Date.now(), partial = $("exPartial").checked;
  const cur = alignDown(now, tf); // start of the forming candle
  let from, to;
  if (ex.period === "custom") {
    from = new Date($("exFrom").value).getTime();
    to = new Date($("exTo").value).getTime();
    if (!(from < to)) return { error: "“From” must be before “To”." };
    from = alignDown(from, tf);
    to = Math.min(to, partial ? now + 1 : cur);
  } else if (ex.period === "all") {
    from = 0; to = partial ? now + 1 : cur;
  } else {
    to = partial ? now + 1 : cur;
    from = alignDown(cur - ex.period, tf); // whole candles only
  }
  return { from, to };
}

async function refreshExport() {
  const seq = ++ex.seq;
  const w = exportWindow();
  const m = meta[ex.id];
  if (w.error) { showPreview(null, w.error); return; }
  const res = await queryCandles(ex.id, w.from, w.to, ex.tf);
  if (seq !== ex.seq) return; // a newer request is in flight
  ex.data = res;
  ex.window = w;
  // availability note
  const c = res.coverage, parts = [];
  if (ex.tf < 60_000) {
    if (c.secondSince) parts.push(`Tick-level <b>1-second</b> data for ${m.t} recorded since <b>${fmtTime(c.secondSince, 1000)}</b> (when the script was opened), kept 1 hour.`);
    if (w.from < (c.secondSince ?? Infinity) && ex.period !== "all") parts.push(`<span class="warn">Seconds timeframes only cover the time since the script was opened.</span>`);
  } else if (c.minute) {
    parts.push(`<b>1-minute</b> data from <b>${fmtTime(c.minute.from, 60_000)}</b>. Live broadcast since <b>${fmtTime(res.feedStart, 1000)}</b>; earlier bars are simulated history.`);
  }
  if (res.error) parts.push(`<span class="warn">${esc(res.error)}</span>`);
  $("exAvail").innerHTML = parts.join(" ");
  showPreview(res.rows);
}

function showPreview(rows, error) {
  const n = rows ? rows.length / CANDLE_STRIDE : 0;
  const tf = ex.tf, m = meta[ex.id];
  $("exGo").disabled = !n;
  if (!n) {
    $("exCount").textContent = "0 candles";
    $("exSpan").textContent = "";
    $("exTable").innerHTML = `<div class="m-empty">${error ? esc(error) : "No candles in this period yet. Try a longer period, or wait for more broadcast data."}</div>`;
    $("exFile").textContent = "";
    return;
  }
  const t0 = rows[0], t1 = rows[(n - 1) * CANDLE_STRIDE];
  $("exCount").textContent = `${n.toLocaleString()} candle${n === 1 ? "" : "s"}`;
  $("exSpan").textContent = `${TF_LABEL[tf]} · ${fmtDT(t0)} → ${fmtTime(t1 + tf, tf)}`;
  const cell = (v, cls = "") => `<div class="${cls}">${v}</div>`;
  let html = ["Time", "Open", "High", "Low", "Close", "Volume"].map((h, i) => cell(h, i ? "h" : "h t")).join("");
  const row = (i) => {
    const o = i * CANDLE_STRIDE, up = rows[o + 4] >= rows[o + 1];
    return cell(fmtTime(rows[o], tf), "t") + cell(price(rows[o + 1])) + cell(price(rows[o + 2])) + cell(price(rows[o + 3])) + cell(price(rows[o + 4]), up ? "up" : "down") + cell(compact(rows[o + 5]));
  };
  if (n <= 12) for (let i = 0; i < n; i++) html += row(i);
  else { for (let i = 0; i < 4; i++) html += row(i); html += `<div class="m-gap">… ${(n - 8).toLocaleString()} more …</div>`; for (let i = n - 4; i < n; i++) html += row(i); }
  $("exTable").innerHTML = `<div class="m-grid">${html}</div>`;
  $("exFile").textContent = exportFilename(m.t, tf, t0, t1 + tf);
}

function exportFilename(ticker, tf, from, to) {
  const sameDay = new Date(from).toDateString() === new Date(to).toDateString();
  return `${ticker}_${TF_LABEL[tf]}_${stamp(from, true, tf < 60_000)}-${stamp(to, !sameDay, tf < 60_000)}.xlsx`;
}

function exportCandles() {
  const rows = ex.data?.rows;
  const n = rows ? rows.length / CANDLE_STRIDE : 0;
  if (!n) return;
  const tf = ex.tf, m = meta[ex.id], extra = $("exExtra").checked;
  const dateFmt = tf < 60_000 ? "dd-mmm-yyyy hh:mm:ss" : "dd-mmm-yyyy hh:mm";
  const columns = [
    { header: "Date & time", format: dateFmt, width: 22 },
    { header: "Open", format: "#,##0.00", width: 12 }, { header: "High", format: "#,##0.00", width: 12 },
    { header: "Low", format: "#,##0.00", width: 12 }, { header: "Close", format: "#,##0.00", width: 12 },
    { header: "Volume", format: "#,##0", width: 14 },
  ];
  if (extra) columns.push(
    { header: "VWAP", format: "#,##0.00", width: 12 }, { header: "Trades", format: "#,##0", width: 10 },
    { header: "Change", format: "#,##0.00;[Red]-#,##0.00", width: 11 }, { header: "Change %", format: "0.00%;[Red]-0.00%", width: 11 },
  );
  const out = [];
  let hi = -Infinity, lo = Infinity, vol = 0, pv = 0, trades = 0;
  for (let i = 0; i < n; i++) {
    const o = i * CANDLE_STRIDE;
    const [t, op, h, l, c, v, vw, tr] = rows.subarray(o, o + CANDLE_STRIDE);
    const r = [new Date(t), op, h, l, c, v];
    if (extra) r.push(+vw.toFixed(4), tr, +(c - op).toFixed(4), op ? (c - op) / op : null);
    out.push(r);
    if (h > hi) hi = h; if (l < lo) lo = l; vol += v; pv += vw * v; trades += tr;
  }
  const first = rows[1], last = rows[(n - 1) * CANDLE_STRIDE + 4];
  const from = rows[0], to = rows[(n - 1) * CANDLE_STRIDE] + tf;
  const sheets = [{ name: `${m.t} ${TF_LABEL[tf]}`, columns, rows: out }];
  if ($("exSummary").checked) {
    const r2x = (v) => Math.round(v * 100) / 100;
    sheets.push({
      name: "Summary", autoFilter: false,
      columns: [{ header: "Field", width: 22 }, { header: "Value", width: 34 }],
      rows: [
        ["Symbol", m.t], ["Company", m.name], ["Sector", m.sector], ["Timeframe", TF_LABEL[tf]],
        ["From", fmtDT(from)], ["To", fmtDT(to)], ["Candles", n],
        ["Period open", r2x(first)], ["Period high", r2x(hi)], ["Period low", r2x(lo)], ["Period close", r2x(last)],
        ["Change", r2x(last - first)], ["Change %", `${r2x(((last - first) / first) * 100)}%`],
        ["Total volume", vol], ["Trades", trades], ["VWAP", vol ? r2x(pv / vol) : ""],
        ["Generated", fmtDT(Date.now())], ["Time zone", Intl.DateTimeFormat().resolvedOptions().timeZone],
        ["Source", "hypertick broadcast recorder (simulated feed)"],
      ],
    });
  }
  const name = exportFilename(m.t, tf, from, to);
  downloadBytes(name, toXLSX(sheets));
  $("exportDlg").close();
  toast(`Exported <b>${n.toLocaleString()}</b> ${TF_LABEL[tf]} candles · ${esc(name)}`);
}

$("exTf").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; ex.tf = +b.dataset.tf; paintExportControls(); refreshExport(); });
$("exPeriod").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  ex.period = b.dataset.p === "all" || b.dataset.p === "custom" ? b.dataset.p : +b.dataset.p;
  paintExportControls(); refreshExport();
});
for (const id of ["exFrom", "exTo", "exPartial"]) $(id).addEventListener("change", refreshExport);
$("exGo").addEventListener("click", exportCandles);
// keep the preview live while the dialog is open
setInterval(() => { if ($("exportDlg").open) refreshExport(); }, 2000);

Object.assign(window, { grid, store, runActions, localParse, openExport, queryCandles });
