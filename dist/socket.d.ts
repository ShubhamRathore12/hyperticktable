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
export declare function createSocket(opts: SocketOptions): Socket;
