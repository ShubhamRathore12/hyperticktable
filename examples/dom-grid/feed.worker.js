// Simulated exchange feed running OFF the main thread, plus a broadcast recorder
// that turns every tick into candles for export.
// Swap the setInterval for createSocket({ url, onMessage }) to use a real feed.
import { runFeedWorker } from "../../dist/worker.js";
import { CandleRecorder } from "../../dist/candles.js";

const N = 3000;
const SECTORS = 10;
const BACKFILL_MIN = 60; // simulated history so exports have data right away
const price = new Float64Array(N).map(() => 20 + Math.random() * 480);
const sector = Uint8Array.from({ length: N }, (_, i) => (i * 7 + 3) % SECTORS); // must match the page
const sectorLevel = new Float64Array(SECTORS); // percent, mean-reverting
const vol = new Float64Array(N);
let rate = 100_000; // ticks/sec
let feed; // set below; messages may arrive before it exists

// ---- broadcast recorder: 1-minute bars for every symbol, 1-second bars for opened scripts
const minute = new CandleRecorder({ interval: 60_000, maxBars: 480, initialBars: 16, trackAll: true });
const second = new CandleRecorder({ interval: 1_000, maxBars: 3_600 });
const feedStart = Date.now();

// Backfill: a random walk that ends at today's starting price, 4 prints per minute (O, H, L, C).
{
  const start = feedStart - (feedStart % 60_000) - BACKFILL_MIN * 60_000;
  for (let i = 0; i < N; i++) {
    const path = new Float64Array(BACKFILL_MIN + 1);
    path[BACKFILL_MIN] = price[i];
    for (let m = BACKFILL_MIN - 1; m >= 0; m--) path[m] = path[m + 1] * (1 + (Math.random() - 0.5) * 0.006);
    for (let m = 0; m < BACKFILL_MIN; m++) {
      const t = start + m * 60_000, o = path[m], c = path[m + 1];
      const hi = Math.max(o, c) * (1 + Math.random() * 0.002), lo = Math.min(o, c) * (1 - Math.random() * 0.002);
      const sz = () => 100 + Math.floor(Math.random() * 3000);
      minute.trade(i, t + 1, o, sz());
      minute.trade(i, t + 15_000, hi, sz());
      minute.trade(i, t + 30_000, lo, sz());
      minute.trade(i, t + 59_000, c, sz());
    }
  }
}
const open = price.slice();
const high = price.slice();
const low = price.slice();

self.onmessage = (e) => {
  const m = e.data;
  if (!m) return;
  if (m.rate) rate = m.rate;
  if (m.type === "track") second.track(m.id);
  if (m.type === "flushMs") feed?.setFlushMs(m.ms);
  if (m.type === "candles") {
    const useSec = m.tf < 60_000 || m.tf % 60_000 !== 0;
    const rec = useSec ? second : minute;
    let rows = new Float64Array(0), error = null;
    try { rows = rec.range(m.id, m.from, m.to, m.tf, m.align || 0); } catch (err) { error = String(err.message || err); }
    self.postMessage({
      type: "candles", req: m.req, rows, error, source: useSec ? "1s" : "1m",
      coverage: { minute: minute.coverage(m.id), second: second.coverage(m.id), secondSince: second.isTracked(m.id) ? second.since(m.id) : null },
      feedStart, backfillFrom: feedStart - (feedStart % 60_000) - BACKFILL_MIN * 60_000,
    }, [rows.buffer]);
  }
};

feed = runFeedWorker({
  fields: ["bid", "ask", "last", "chg", "volume", "high", "low"],
  flushMs: 16,
  connect(emit) {
    /** One broadcast tick: update state, record candles, publish. */
    const tick = (i, p, size, now) => {
      if (p > high[i]) high[i] = p;
      if (p < low[i]) low[i] = p;
      vol[i] += size;
      minute.trade(i, now, p, size);
      second.trade(i, now, p, size);
      const half = Math.max(0.005, p * 0.00004);
      emit("SYM" + i, { bid: p - half, ask: p + half, last: p, chg: ((p - open[i]) / open[i]) * 100, volume: vol[i], high: high[i], low: low[i] });
    };
    const t = setInterval(() => {
      const now = Date.now();
      // slow-moving sector factors so sectors trend together
      for (let s = 0; s < SECTORS; s++) sectorLevel[s] = sectorLevel[s] * 0.999 + (Math.random() - 0.5) * 0.06;
      const n = Math.round(rate / 100);
      for (let k = 0; k < n; k++) {
        // skewed like real markets: low ids trade far more often
        const i = Math.floor(N * Math.random() ** 3);
        const burst = Math.random() < 0.0004 ? 25 : 1;
        price[i] *= 1 + (Math.random() - 0.5) * 0.002 * Math.sqrt(burst);
        tick(i, price[i] * (1 + sectorLevel[sector[i]] / 100), Math.floor(Math.random() * 500 * burst), now);
      }
      // news-like events on a random (often illiquid) name: volume spike + price jump
      if (Math.random() < 0.04) {
        const i = Math.floor(Math.random() * N);
        price[i] *= 1 + (Math.random() < 0.5 ? -1 : 1) * (0.01 + Math.random() * 0.02);
        tick(i, price[i] * (1 + sectorLevel[sector[i]] / 100), 50_000 + Math.floor(Math.random() * 200_000), now);
      }
      self.postMessage({ stat: n });
    }, 10);
    return () => clearInterval(t);
  },
});
