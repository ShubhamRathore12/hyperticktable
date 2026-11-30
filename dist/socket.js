/** Auto-reconnecting WebSocket. Works in browsers, Web Workers, Node 22+, Bun, Deno. */
export function createSocket(opts) {
    const WS = opts.WebSocket ?? globalThis.WebSocket;
    const maxBackoff = opts.maxBackoff ?? 10_000;
    let ws = null;
    let status = "closed";
    let attempt = 0;
    let closed = false;
    let timer;
    const setStatus = (s) => {
        status = s;
        opts.onStatus?.(s);
    };
    const send = (data) => {
        if (!ws || ws.readyState !== 1)
            return false;
        ws.send(data);
        return true;
    };
    const connect = () => {
        if (closed)
            return;
        setStatus("connecting");
        const url = typeof opts.url === "function" ? opts.url() : opts.url;
        const sock = new WS(url, opts.protocols);
        ws = sock;
        if (opts.binaryType)
            sock.binaryType = opts.binaryType;
        sock.onopen = () => {
            attempt = 0;
            setStatus("open");
            opts.onOpen?.(send);
        };
        sock.onmessage = (ev) => opts.onMessage(ev.data);
        sock.onclose = () => {
            if (ws !== sock)
                return;
            ws = null;
            setStatus("closed");
            if (closed)
                return;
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
