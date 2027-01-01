declare module "*/stream.js" {
  export function subscribeChat(
    project: string,
    thread: string,
    change: (state: import("./model").Snapshot) => void,
    status: (state: "connected" | "reconnecting" | "denied") => void,
  ): () => void;
}

declare module "*/secure.js" {
  export function forget(): Promise<void>;
  export function remember(value: unknown): Promise<void>;
  export function deadline(ms: number, parent?: AbortSignal): AbortSignal;
  export function remoteFetch(
    path: string,
    options?: RequestInit,
  ): Promise<Response>;
  export function remoteSocket(path: string): {
    close(): void;
    send(text: string): boolean;
    onclose: (() => void) | null;
    onmessage: ((event: { data: string }) => void) | null;
  };
}
