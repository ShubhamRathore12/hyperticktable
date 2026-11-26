"use client"; // Next.js App Router: market components are client components

import { TickStore, OrderBook, createSocket } from "hypertick";
import { Tick, useBook, useTick } from "hypertick/react";
import { fixed, percent } from "hypertick/dom";

// 1) One store for the whole app, created at module scope (outside React).
export const quotes = new TickStore({ fields: ["bid", "ask", "last", "chg"] });
export const book = new OrderBook({ maxDepth: 50 });

// 2) Connect once. Writes never touch React state.
if (typeof window !== "undefined") {
  createSocket({
    url: "wss://your-feed.example/ws",
    onOpen: (send) => send(JSON.stringify({ subscribe: ["AAPL", "MSFT", "NVDA"] })),
    onMessage: (raw) => {
      const m = JSON.parse(raw as string);
      if (m.type === "quote") quotes.update(m.s, { bid: m.b, ask: m.a, last: m.p, chg: m.c });
      if (m.type === "l2") for (const [side, px, sz] of m.levels) book.apply(side, px, sz);
    },
  });
}

// 3a) Hot cells: <Tick/> renders once, then patches the DOM directly (0 re-renders).
export function Watchlist({ symbols }: { symbols: string[] }) {
  return (
    <table>
      <tbody>
        {symbols.map((s) => (
          <tr key={s}>
            <td>{s}</td>
            <Tick as="td" store={quotes} symbol={s} field="bid" format={fixed(2)} />
            <Tick as="td" store={quotes} symbol={s} field="ask" format={fixed(2)} />
            <Tick as="td" store={quotes} symbol={s} field="last" format={fixed(2)} />
            <Tick as="td" store={quotes} symbol={s} field="chg" format={percent} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// 3b) Logic that needs the value: hook re-renders max once per frame, only this component.
export function BuyButton({ symbol }: { symbol: string }) {
  const ask = useTick(quotes, symbol, "ask");
  return <button disabled={!(ask > 0)}>Buy @ {ask.toFixed(2)}</button>;
}

// 3c) Order book ladder: one render per frame no matter how many L2 updates arrive.
export function Ladder() {
  const { bids, asks, spread } = useBook(book, 15);
  return (
    <div>
      {asks.slice().reverse().map((l) => <div key={"a" + l.price}>{l.price.toFixed(2)} · {l.size}</div>)}
      <div>spread {spread.toFixed(2)}</div>
      {bids.map((l) => <div key={"b" + l.price}>{l.price.toFixed(2)} · {l.size}</div>)}
    </div>
  );
}
