import { test } from "node:test";
import assert from "node:assert/strict";
import { TickStore, SortedView, sortIds, manual } from "../src/index.ts";

const make = () => {
  const s = new TickStore({ fields: ["last"], schedule: manual });
  s.set("A", "last", 3); s.set("B", "last", 1); s.set("C", "last", 2); s.id("D"); // D = NaN
  return s;
};

test("sortIds ascending / descending, NaN last", () => {
  const s = make();
  assert.deepEqual([...sortIds(s, "last", 1)].map((i) => s.symbol(i)), ["B", "C", "A", "D"]);
  assert.deepEqual([...sortIds(s, "last", -1)].map((i) => s.symbol(i)), ["A", "C", "B", "D"]);
});

test("sortIds with key function and subset", () => {
  const s = make();
  const rank = (id: number) => -s.symbol(id).charCodeAt(0);
  assert.deepEqual([...sortIds(s, rank, 1, [0, 1, 2])].map((i) => s.symbol(i)), ["C", "B", "A"]);
});

test("SortedView notifies only when order changes", () => {
  const s = make();
  const orders: string[][] = [];
  const v = new SortedView(s, { by: "last", interval: 0, onChange: (o) => orders.push([...o].map((i) => s.symbol(i))) });
  s.set("B", "last", 1.5); s.flush(); v.refresh();
  assert.equal(orders.length, 0, "same order -> no notify");
  s.set("B", "last", 10); s.flush(); v.refresh();
  assert.deepEqual(orders.at(-1), ["C", "A", "B", "D"]);
  v.sort("last", -1);
  assert.deepEqual(orders.at(-1), ["B", "A", "C", "D"]);
  v.destroy();
});

test("sorts 10k symbols quickly", () => {
  const s = new TickStore({ fields: ["last"], schedule: manual, capacity: 10_000 });
  for (let i = 0; i < 10_000; i++) s.set("S" + i, "last", Math.random());
  sortIds(s, "last");
  const t = performance.now();
  const o = sortIds(s, "last", -1);
  const ms = performance.now() - t;
  for (let i = 1; i < o.length; i++) assert.ok(s.get(o[i - 1]!, "last") >= s.get(o[i]!, "last"));
  assert.ok(ms < 50, `took ${ms}ms`);
  console.log(`  sorted 10,000 symbols in ${ms.toFixed(2)} ms`);
});
