// Demo server: static files + AI endpoints backed by Claude.
// Usage: node examples/serve.js   (AI needs ANTHROPIC_API_KEY in the environment)
//
// The API key stays on this server; the browser only talks to /api/ai/*.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const port = Number(process.env.PORT ?? 5190);

const MODEL = "claude-opus-5-5";
// Server-side refusal fallback: if Claude Opus 5.5 declines, the API retries on a fallback model.
const FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };

let client = null;
let aiStatus = { ok: false, reason: "checking" };
let checkedAt = 0;

async function checkAI() {
  if (Date.now() - checkedAt < 60_000 && aiStatus.reason !== "checking") return aiStatus;
  checkedAt = Date.now();
  try {
    client ??= new Anthropic();
    await client.models.retrieve(MODEL);
    aiStatus = { ok: true, model: MODEL };
  } catch (err) {
    client = null;
    aiStatus = {
      ok: false,
      reason: err instanceof Anthropic.AuthenticationError
        ? "Invalid API key"
        : "Set ANTHROPIC_API_KEY and restart `npm run demo`",
    };
  }
  return aiStatus;
}

// ---------------------------------------------------------------- schemas

const Action = z.object({
  type: z.enum([
    "filter", "clear_filters", "sort", "group", "ungroup", "show_columns", "hide_columns",
    "search", "alert", "pin", "select", "view", "density", "pause", "resume", "export", "explain", "export_candles", "update_interval",
  ]),
  column: z.string().nullable().describe("Column key the action applies to"),
  op: z.enum([">", "<", ">=", "<=", "=", "between"]).nullable(),
  value: z.number().nullable(),
  value2: z.number().nullable(),
  values: z.array(z.string()).nullable().describe("Set-filter values, column keys, or tickers"),
  direction: z.enum(["asc", "desc"]).nullable(),
  text: z.string().nullable().describe("Search text, ticker, view name (grid|cards|heatmap), density (compact|comfortable|spacious) or export format (csv|excel)"),
});
const Plan = z.object({
  reply: z.string().describe("One short sentence telling the user what you did"),
  actions: z.array(Action),
});

const COMMAND_SYSTEM = `You control a live market-data grid for a trader. Turn the user's request into grid actions.

Action semantics:
- filter: numeric filter on a column (op, value, value2 for between) OR set filter (values) on a text column such as sector. Several filters combine with AND.
- clear_filters: remove all filters and search.
- sort: column + direction. Multiple sort actions = multi-column sort in order.
- group / ungroup: group rows by a text column (column).
- show_columns / hide_columns: values = column keys.
- search: free-text symbol/company search (text).
- alert: price alert. text = ticker, op ">" (crosses above) or "<" (crosses below), value = price.
- pin: pin tickers (values) to the top of the grid.
- select: highlight tickers (values).
- view: text = grid | cards | heatmap.  density: text = compact | comfortable | spacious.
- pause / resume live updates.  export: text = csv | excel.
- explain: text = ticker; asks for an AI explanation of that symbol's moves.
- update_interval: how often prices repaint on screen. value = milliseconds (0 = live/every frame, e.g. 500, 1000, 2000).
- export_candles: export OHLC candle data to Excel. text = ticker (null = the open script), value = timeframe in SECONDS (1,5,15,30,60,180,300,900,1800,3600), value2 = lookback period in MINUTES (null = default). Opens an export dialog for the user to confirm.

Data conventions: "chg" is percent change today (1.5 means +1.5%). "volume" is shares. "spread" is in basis points.
"Gainers" = sort chg desc; "losers" = sort chg asc. "Top N" cannot limit rows; sort instead and say so in the reply.
Use only column keys and sector names from the context. If the request is unclear or impossible, return no actions and explain briefly in reply.`;

const BRIEF_SYSTEM = `You are a sharp sell-side market strategist writing for an active trader.
You receive a JSON snapshot of a live (simulated) market. Use only those numbers; never invent news, catalysts or prices.
Write tight Markdown: a one-line headline, then short sections with bullet points. Bold the tickers. Keep it under 220 words.`;

// ---------------------------------------------------------------- handlers

async function readJSON(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 2_000_000) throw new Error("payload too large");
  }
  return JSON.parse(body || "{}");
}

function sendJSON(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(obj));
}

function apiError(res, err) {
  console.error("[ai]", err?.status ?? "", err?.message ?? err);
  const status =
    err instanceof Anthropic.RateLimitError ? 429 :
    err instanceof Anthropic.AuthenticationError ? 401 :
    err instanceof Anthropic.BadRequestError ? 400 :
    err instanceof Anthropic.APIError ? 502 : 500;
  if (!res.headersSent) sendJSON(res, status, { error: err?.message ?? "AI request failed" });
  else res.end(`\n\n_AI error: ${err?.message ?? "request failed"}_`);
}

async function handleCommand(req, res) {
  const status = await checkAI();
  if (!status.ok) return sendJSON(res, 503, { error: status.reason });
  const { prompt, context } = await readJSON(req);
  if (!prompt || typeof prompt !== "string") return sendJSON(res, 400, { error: "prompt required" });
  try {
    const msg = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      ...FALLBACK,
      output_config: { effort: "low", format: betaZodOutputFormat(Plan) },
      system: COMMAND_SYSTEM,
      messages: [{ role: "user", content: `Grid context:\n${JSON.stringify(context)}\n\nRequest: ${prompt}` }],
    });
    if (msg.stop_reason === "refusal") return sendJSON(res, 200, { reply: "Claude declined that request.", actions: [] });
    if (!msg.parsed_output) return sendJSON(res, 502, { error: "Could not parse AI response" });
    sendJSON(res, 200, msg.parsed_output);
  } catch (err) {
    apiError(res, err);
  }
}

async function handleStream(req, res) {
  const status = await checkAI();
  if (!status.ok) return sendJSON(res, 503, { error: status.reason });
  const { kind, snapshot, question } = await readJSON(req);
  const ask =
    kind === "symbol"
      ? `Explain what this symbol is doing right now versus its sector and the market, what stands out in its recent price path, liquidity and any signal flags, and what a trader should watch next.${question ? ` Trader's question: ${question}` : ""}`
      : `Write a market brief: overall breadth and tone, sector leadership/laggards, biggest movers, unusual activity (signals), and 3 things to watch.${question ? ` Trader's question: ${question}` : ""}`;
  res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" });
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    ...FALLBACK,
    output_config: { effort: "low" },
    system: BRIEF_SYSTEM,
    messages: [{ role: "user", content: `Snapshot:\n${JSON.stringify(snapshot)}\n\n${ask}` }],
  });
  req.on("close", () => { if (!res.writableEnded) stream.abort(); });
  stream.on("text", (t) => res.write(t));
  try {
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") res.write("\n\n_Claude declined this request._");
    res.end();
  } catch (err) {
    if (!res.writableEnded) apiError(res, err);
  }
}

// ----------------------------------------------------------------- server

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/api/ai/status") return sendJSON(res, 200, await checkAI());
    if (url.pathname === "/api/ai/command" && req.method === "POST") return await handleCommand(req, res);
    if (url.pathname === "/api/ai/stream" && req.method === "POST") return await handleStream(req, res);
  } catch (err) {
    return apiError(res, err);
  }
  let path = normalize(decodeURIComponent(url.pathname));
  if (path.endsWith("/")) path += "index.html";
  const file = join(root, path);
  if (!file.startsWith(root) || file.includes("node_modules")) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, () => {
  console.log(`hypertick demo: http://localhost:${port}/examples/dom-grid/`);
  checkAI().then((s) => console.log(s.ok ? `AI: connected (${s.model})` : `AI: offline — ${s.reason}`));
});
