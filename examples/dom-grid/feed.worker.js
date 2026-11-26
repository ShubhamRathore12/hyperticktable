// Simulated exchange feed running OFF the main thread.
// Swap the setInterval for createSocket({ url, onMessage }) to use a real feed.
import { runFeedWorker } from "../../dist/worker.js";

const N = 3000;
const SECTORS = 10;
const price = new Float64Array(N).map(() => 20 + Math.random() * 480);
const open = price.slice();
const high = price.slice();
const low = price.slice();
const vol = new Float64Array(N);
const sector = Uint8Array.from({ length: N }, (_, i) => (i * 7 + 3) % SECTORS); // must match the page
const sectorLevel = new Float64Array(SECTORS); // percent, mean-reverting
let rate = 100_000; // ticks/sec
self.onmessage = (e) => { if (e.data?.rate) rate = e.data.rate; };

runFeedWorker({
  fields: ["bid", "ask", "last", "chg", "volume", "high", "low"],
  flushMs: 16,
  connect(emit) {
    const t = setInterval(() => {
      // slow-moving sector factors so sectors trend together
      for (let s = 0; s < SECTORS; s++) sectorLevel[s] = sectorLevel[s] * 0.999 + (Math.random() - 0.5) * 0.06;
      const n = Math.round(rate / 100);
      for (let k = 0; k < n; k++) {
        // skewed like real markets: low ids trade far more often
        const i = Math.floor(N * Math.random() ** 3);
        // occasional bursts create volume spikes / breakouts for the signal detector
        const burst = Math.random() < 0.0004 ? 25 : 1;
        price[i] *= 1 + (Math.random() - 0.5) * 0.002 * Math.sqrt(burst);
        const p = price[i] * (1 + sectorLevel[sector[i]] / 100);
        if (p > high[i]) high[i] = p;
        if (p < low[i]) low[i] = p;
        vol[i] += Math.floor(Math.random() * 500 * burst);
        const half = Math.max(0.005, p * 0.00004);
        emit("SYM" + i, { bid: p - half, ask: p + half, last: p, chg: ((p - open[i]) / open[i]) * 100, volume: vol[i], high: high[i], low: low[i] });
      }
      // news-like events on a random (often illiquid) name: volume spike + price jump
      if (Math.random() < 0.04) {
        const i = Math.floor(Math.random() * N);
        price[i] *= 1 + (Math.random() < 0.5 ? -1 : 1) * (0.01 + Math.random() * 0.02);
        const p = price[i] * (1 + sectorLevel[sector[i]] / 100);
        if (p > high[i]) high[i] = p;
        if (p < low[i]) low[i] = p;
        vol[i] += 50_000 + Math.floor(Math.random() * 200_000);
        const half = Math.max(0.005, p * 0.00004);
        emit("SYM" + i, { bid: p - half, ask: p + half, last: p, chg: ((p - open[i]) / open[i]) * 100, volume: vol[i], high: high[i], low: low[i] });
      }
      self.postMessage({ stat: n });
    }, 10);
    return () => clearInterval(t);
  },
});
