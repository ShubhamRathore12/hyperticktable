import { test } from "node:test";
import assert from "node:assert/strict";
import { TickStore, OrderBook, CandleSeries, RingBuffer, manual } from "../src/index.ts";
import { tick } from "../src/svelte.ts";

test("store coalesces many writes into one notification per symbol", () => {
  const s = new TickStore({ fields: ["bid", "ask", "last"], schedule: manual });
  let calls = 0;
  s.subscribe("AAPL", () => calls++);
  for (let i = 0; i < 1000; i++) s.set("AAPL", "last", 100 + i);
  assert.equal(calls, 0);
  s.flush();
  assert.equal(calls, 1);
  assert.equal(s.get("AAPL", "last"), 1099);
  assert.equal(s.direction("AAPL", "last"), 1);
  s.flush();
  assert.equal(calls, 1, "no notification without changes");
});

test("unchanged writes do not notify", () => {
  const s = new TickStore({ fields: ["last"], schedule: manual });
  s.set("X", "last", 5); s.flush();
  let calls = 0;
  s.subscribe("X", () => calls++);
  s.set("X", "last", 5); s.flush();
  assert.equal(calls, 0);
});

test("store grows past capacity and keeps data", () => {
  const s = new TickStore({ fields: ["a", "b"], capacity: 16, schedule: manual });
  for (let i = 0; i < 5000; i++) s.update("S" + i, { a: i, b: -i });
  const seen: number[] = [];
  s.subscribeBatch((ids, n) => { for (let i = 0; i < n; i++) seen.push(ids[i]!); });
  s.flush();
  assert.equal(seen.length, 5000);
  assert.equal(s.get("S4999", "b"), -4999);
  assert.equal(s.get("S0", "a"), 0);
});

test("listeners may write during flush (re-scheduled, not lost)", () => {
  const s = new TickStore({ fields: ["v"], schedule: manual });
  s.subscribe("A", () => s.set("B", "v", s.get("A", "v") * 2));
  let b = 0;
  s.subscribe("B", () => b++);
  s.set("A", "v", 3); s.flush();
  assert.equal(b, 0);
  s.flush();
  assert.equal(b, 1);
  assert.equal(s.get("B", "v"), 6);
});

test("setPacked skips NaN", () => {
  const s = new TickStore({ fields: ["bid", "ask"], schedule: manual });
  s.update("X", { bid: 1, ask: 2 });
  s.setPacked(s.id("X"), [NaN, 3]);
  assert.deepEqual(s.row("X"), { bid: 1, ask: 3 });
});

test("unsubscribe stops delivery", () => {
  const s = new TickStore({ fields: ["v"], schedule: manual });
  let n = 0;
  const off = s.subscribe("A", () => n++);
  s.set("A", "v", 1); s.flush(); off();
  s.set("A", "v", 2); s.flush();
  assert.equal(n, 1);
});

test("order book sorts, updates, deletes and accumulates", () => {
  const b = new OrderBook({ schedule: manual });
  b.apply("bid", 99, 5); b.apply("bid", 101, 1); b.apply("bid", 100, 2);
  b.apply("ask", 103, 4); b.apply("ask", 102, 3);
  assert.equal(b.bestBid, 101); assert.equal(b.bestAsk, 102); assert.equal(b.spread, 1);
  assert.deepEqual(b.levels("bid", 3).map((l) => [l.price, l.size, l.total]), [[101, 1, 1], [100, 2, 3], [99, 5, 8]]);
  b.apply("bid", 101, 0);
  assert.equal(b.bestBid, 100);
  b.apply("ask", 102, 10);
  assert.equal(b.asks.sizeAt(102), 10);
  let n = 0; b.subscribe(() => n++); b.apply("ask", 104, 1); b.apply("ask", 105, 1); b.flush();
  assert.equal(n, 1);
});

test("order book maxDepth and growth", () => {
  const b = new OrderBook({ schedule: manual, maxDepth: 50 });
  for (let i = 0; i < 500; i++) b.apply("ask", 1000 - i, 1);
  assert.equal(b.asks.length, 50);
  assert.equal(b.bestAsk, 501);
});

test("ring buffer wraps", () => {
  const r = new RingBuffer(3);
  [1, 2, 3, 4, 5].forEach((v) => r.push(v));
  assert.equal(r.length, 3);
  assert.deepEqual([...r.column(0)], [3, 4, 5]);
  assert.equal(r.get(-1), 5);
});

test("candles aggregate OHLCV", () => {
  const c = new CandleSeries({ interval: 1000, schedule: manual });
  c.addTrade(1000, 10, 1); c.addTrade(1500, 12, 2); c.addTrade(1700, 9, 1); c.addTrade(2100, 11, 5);
  assert.deepEqual(c.toArray(), [
    { time: 1000, open: 10, high: 12, low: 9, close: 9, volume: 4 },
    { time: 2000, open: 11, high: 11, low: 11, close: 11, volume: 5 },
  ]);
});

test("svelte readable contract", () => {
  const s = new TickStore({ fields: ["last"], schedule: manual });
  s.set("A", "last", 1);
  const got: number[] = [];
  const off = tick(s, "A", "last").subscribe((v) => got.push(v));
  s.set("A", "last", 2); s.flush(); off();
  assert.deepEqual(got, [1, 2]);
});

test("setSchedule changes delivery pace at runtime; pending delivery moves to the new schedule", async () => {
  const s = new TickStore({ fields: ["v"], schedule: manual });
  let n = 0;
  s.subscribe("A", () => n++);
  s.set("A", "v", 1); // pending under `manual` (would never deliver)
  assert.equal(n, 0);
  const queued: Array<() => void> = [];
  s.setSchedule((flush) => { queued.push(flush); }); // e.g. a timer-based pace
  assert.equal(queued.length, 1, "pending delivery re-requested on the new schedule");
  queued[0]!();
  assert.equal(n, 1);
  // a stale callback from an older schedule is ignored
  s.set("A", "v", 2);
  const stale = queued.at(-1)!;
  s.setSchedule((flush) => flush()); // switch to sync: pending flushes now
  assert.equal(n, 2);
  stale();
  s.set("A", "v", 3); // sync now
  assert.equal(n, 3);
});

test("every(ms) paces deliveries", async () => {
  const { every } = await import("../src/index.ts");
  const s = new TickStore({ fields: ["v"], schedule: every(60) });
  let n = 0;
  s.subscribe("A", () => n++);
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) { s.set("A", "v", i); await new Promise((r) => setTimeout(r, 5)); }
  await new Promise((r) => setTimeout(r, 120));
  const elapsed = performance.now() - t0;
  assert.ok(n >= 2 && n <= Math.ceil(elapsed / 50), `deliveries ${n} in ${elapsed.toFixed(0)}ms`);
  assert.equal(s.get("A", "v"), 49, "no writes lost");
});
