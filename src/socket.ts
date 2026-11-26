export type SocketStatus = "connecting" | "open" | "closed";

export interface SocketOptions {
  url: string | (() => string);
  protocols?: string | string[];
  binaryType?: BinaryType;
  /** Called on every (re)connect; send subscriptions here. */
  onOpen?: (send: (data: string | ArrayBufferLike | ArrayBufferView) => void) => void;
  onMessage: (data: unknown) => void;
  onStatus?: (status: SocketStatus) => void;
  /** Max reconnect delay in ms (exponential backoff with jitter). Default 10s. */
  maxBackoff?: number;
  /** Override for non-browser runtimes. */
  WebSocket?: typeof WebSocket;
}

export interface Socket {
  send(data: string | ArrayBufferLike | ArrayBufferView): boolean;
  close(): void;
  readonly status: SocketStatus;
}

/** Auto-reconnecting WebSocket. Works in browsers, Web Workers, Node 22+, Bun, Deno. */
export function createSocket(opts: SocketOptions): Socket {
  const WS = opts.WebSocket ?? globalThis.WebSocket;
  const maxBackoff = opts.maxBackoff ?? 10_000;
  let ws: WebSocket | null = null;
  let status: SocketStatus = "closed";
  let attempt = 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const setStatus = (s: SocketStatus) => {
    status = s;
    opts.onStatus?.(s);
  };

  const send = (data: string | ArrayBufferLike | ArrayBufferView): boolean => {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(data as string);
    return true;
  };

  const connect = () => {
    if (closed) return;
    setStatus("connecting");
    const url = typeof opts.url === "function" ? opts.url() : opts.url;
    const sock = new WS(url, opts.protocols);
    ws = sock;
    if (opts.binaryType) sock.binaryType = opts.binaryType;
    sock.onopen = () => {
      attempt = 0;
      setStatus("open");
      opts.onOpen?.(send);
    };
    sock.onmessage = (ev) => opts.onMessage(ev.data);
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      setStatus("closed");
      if (closed) return;
      const delay = Math.min(maxBackoff, 250 * 2 ** attempt++) * (0.5 + Math.random() / 2);
      timer = setTimeout(connect, delay);
    };
    sock.onerror = () => sock.close();
  };

  connect();

  return {
    send,
    close() {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    },
    get status() {
      return status;
    },
  };
}
