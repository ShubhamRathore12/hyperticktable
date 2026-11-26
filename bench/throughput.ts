/**
 * Compares a typical "emit an object per tick" event bus (what most React/Next
 * trading apps do with setState per message) against hypertick.
 * Frames are simulated: 60 fps at the given tick rate.
 */
import { EventEmitter } from "node:events";
import { TickStore, manual } from "../src/index.ts";

const SYMBOLS = Number(process.argv[2] ?? 2_000);
const TICKS = 2_000_000;
const TICKS_PER_SEC = 200_000;
const PER_FRAME = Math.round(TICKS_PER_SEC / 60);
const names = Array.from({ length: SYMBOLS }, (_, i) => "SYM" + i);
const rand = new Float64Array(TICKS).map(() => Math.random());

function naive() {
  const bus = new EventEmitter();
  bus.setMaxListeners(0);
  const state: Record<string, { bid: number; ask: number; last: number }> = {};
  let renders = 0;
  for (const n of names) bus.on(n, (q) => { state[n] = { ...state[n], ...q }; renders++; });
  const t0 = performance.now();
  for (let i = 0; i < TICKS; i++) {
    const r = rand[i]!;
    const sym = names[(r * SYMBOLS) | 0]!;
    const p = 100 + r;
    bus.emit(sym, { bid: p - 0.01, ask: p + 0.01, last: p });
  }
  return { ms: performance.now() - t0, renders };
}

function hyper() {
  const store = new TickStore({ fields: ["bid", "ask", "last"], capacity: SYMBOLS, schedule: manual });
  const ids = names.map((n) => store.id(n));
  let renders = 0;
  for (const id of ids) store.subscribe(id, () => { renders++; });
  const row = new Float64Array(3);
  const t0 = performance.now();
  for (let i = 0; i < TICKS; i++) {
    const r = rand[i]!;
    const id = ids[(r * SYMBOLS) | 0]!;
    const p = 100 + r;
    row[0] = p - 0.01; row[1] = p + 0.01; row[2] = p;
    store.setPacked(id, row);
    if (i % PER_FRAME === PER_FRAME - 1) store.flush();
  }
  store.flush();
  return { ms: performance.now() - t0, renders };
}

for (let w = 0; w < 2; w++) { naive(); hyper(); } // warm-up
const a = naive();
const b = hyper();
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
console.log(`${fmt(TICKS)} ticks, ${fmt(SYMBOLS)} symbols, ${fmt(TICKS_PER_SEC)} ticks/s @ 60fps\n`);
console.log(`naive emitter : ${a.ms.toFixed(0)} ms  (${fmt(TICKS / a.ms * 1000)} ticks/s)  UI updates: ${fmt(a.renders)}`);
console.log(`hypertick     : ${b.ms.toFixed(0)} ms  (${fmt(TICKS / b.ms * 1000)} ticks/s)  UI updates: ${fmt(b.renders)}`);
console.log(`\n=> ${(a.ms / b.ms).toFixed(1)}x faster ingest, ${(a.renders / b.renders).toFixed(1)}x fewer UI updates`);
