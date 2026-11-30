import { test } from "node:test";
import assert from "node:assert/strict";
import { CandleRecorder, unpackCandles } from "../src/index.ts";

const T0 = Date.UTC(2026, 10, 30, 9, 15, 0); // aligned to the minute

test("aggregates ticks into OHLCV + VWAP + trade count", () => {
  const r = new CandleRecorder({ interval: 1000, maxBars: 100, trackAll: true });
  r.trade(0, T0 + 100, 10, 5);
  r.trade(0, T0 + 400, 12, 5);
  r.trade(0, T0 + 900, 9, 10);
  r.trade(0, T0 + 1200, 11, 1);
  const c = unpackCandles(r.range(0, 0, Infinity));
  assert.equal(c.length, 2);
  assert.deepEqual(c[0], { time: T0, open: 10, high: 12, low: 9, close: 9, volume: 20, vwap: (50 + 60 + 90) / 20, trades: 3 });
  assert.deepEqual(c[1], { time: T0 + 1000, open: 11, high: 11, low: 11, close: 11, volume: 1, vwap: 11, trades: 1 });
});

test("re-aggregates base bars to a larger timeframe and respects [from, to)", () => {
  const r = new CandleRecorder({ interval: 1000, maxBars: 1000, trackAll: true });
  for (let s = 0; s < 180; s++) r.trade(0, T0 + s * 1000, 100 + s, 1); // 3 minutes, rising
  const m1 = unpackCandles(r.range(0, T0, T0 + 180_000, 60_000));
  assert.equal(m1.length, 3);
  assert.deepEqual([m1[1]!.open, m1[1]!.high, m1[1]!.low, m1[1]!.close, m1[1]!.volume, m1[1]!.trades], [160, 219, 160, 219, 60, 60]);
  const part = unpackCandles(r.range(0, T0 + 60_000, T0 + 120_000, 60_000));
  assert.equal(part.length, 1);
  assert.equal(part[0]!.time, T0 + 60_000);
  assert.throws(() => r.range(0, 0, Infinity, 1500));
});

test("alignOffset shifts bucket boundaries (local-time candles)", () => {
  const r = new CandleRecorder({ interval: 60_000, maxBars: 1000, trackAll: true });
  for (let m = 0; m < 120; m++) r.trade(0, T0 + m * 60_000, 1, 1); // 09:15 → 11:14 UTC
  const utc = unpackCandles(r.range(0, 0, Infinity, 3_600_000));
  assert.equal(new Date(utc[1]!.time).getUTCMinutes(), 0); // 10:00 UTC boundary
  const ist = unpackCandles(r.range(0, 0, Infinity, 3_600_000, 5.5 * 3_600_000)); // UTC+5:30
  assert.equal(new Date(ist[1]!.time).getUTCMinutes(), 30); // hour boundary at :30 UTC = :00 IST
});

test("grows from small allocation, then wraps at maxBars keeping the newest", () => {
  const r = new CandleRecorder({ interval: 1000, maxBars: 200, initialBars: 16, trackAll: true });
  for (let s = 0; s < 500; s++) r.trade(0, T0 + s * 1000, s, 1);
  const cov = r.coverage(0)!;
  assert.equal(cov.bars, 200);
  assert.equal(cov.from, T0 + 300_000);
  const c = unpackCandles(r.range(0, 0, Infinity));
  assert.equal(c.length, 200);
  assert.equal(c[0]!.open, 300);
  assert.equal(c.at(-1)!.close, 499);
  for (let i = 1; i < c.length; i++) assert.ok(c[i]!.time > c[i - 1]!.time);
});

test("only tracked symbols are recorded when trackAll is false; late ticks ignored", () => {
  const r = new CandleRecorder({ interval: 1000, maxBars: 10 });
  r.trade(1, T0, 5, 1);
  assert.equal(r.coverage(1), null);
  r.track(1, T0);
  r.trade(1, T0 + 2000, 5, 1);
  r.trade(1, T0 + 500, 99, 1); // late
  const c = unpackCandles(r.range(1, 0, Infinity));
  assert.equal(c.length, 1);
  assert.equal(c[0]!.high, 5);
  assert.equal(r.since(1), T0);
});
