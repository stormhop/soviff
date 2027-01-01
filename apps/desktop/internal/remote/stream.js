import { remoteFetch, remoteSocket } from "./secure.js";
import { appendItemDelta } from "./delta.js";

export function applyFrame(current, frame) {
  if (
    !Number.isSafeInteger(frame.seq) ||
    frame.seq < 0 ||
    !frame.session ||
    !frame.threadId
  )
    throw new Error("Invalid cursor");
  if (
    current &&
    (frame.session !== current.session || frame.threadId !== current.threadId)
  )
    throw new Error("Subscription changed");
  const { threadId, session, seq } = frame;
  if (frame.snapshot) return { threadId, session, seq, ...frame.snapshot };
  if (!current) throw new Error("Missing snapshot");
  if (seq <= current.seq) return current;
  if (frame.base !== current.seq) throw new Error("Missing events");
  const items = current.items.slice();
  let applied = current.seq;
  for (const event of frame.events ?? []) {
    if (event.seq <= applied) continue;
    if (
      !Number.isSafeInteger(event.seq) ||
      event.seq > seq ||
      event.type !== "item.delta" ||
      typeof event.data?.delta !== "string"
    )
      throw new Error("Invalid event");
    const index = items.findIndex((item) => item.id === event.itemId);
    if (index < 0) throw new Error("Missing item");
    const item = items[index];
    const { payload } = appendItemDelta(
      { kind: item.kind, payload: { text: item.text } },
      event.data,
    );
    items[index] = { ...item, text: payload.text };
    applied = event.seq;
  }
  return { ...current, items, seq };
}

export function subscribeChat(project, thread, onChange, onStatus = () => {}) {
  const query = new URLSearchParams({ project, thread });
  let current, socket, timer, request;
  let generation = 0,
    attempt = 0,
    stopped = false;

  function disconnect() {
    generation++;
    clearTimeout(timer);
    request?.abort();
    socket?.close();
    socket = null;
  }

  function publish(frame) {
    if (frame.threadId !== thread) throw new Error("Invalid thread");
    const next = applyFrame(current, frame);
    if (next !== current) onChange(next);
    current = next;
  }

  function retry(snapshot) {
    disconnect();
    if (snapshot) current = null;
    if (stopped || document.hidden) return;
    onStatus("reconnecting");
    const delay = Math.min(15000, 400 * 2 ** Math.min(attempt++, 6));
    timer = setTimeout(connect, delay * (0.75 + Math.random() * 0.5));
  }

  async function connect() {
    if (stopped || document.hidden) return;
    disconnect();
    const id = generation;
    const watchdog = () => {
      clearTimeout(timer);
      timer = setTimeout(() => retry(true), 35000);
    };
    watchdog();
    try {
      if (!current) {
        request = new AbortController();
        const response = await remoteFetch("/v1/chat/snapshot?" + query, {
          headers: { "X-Soviff-Remote": "1" },
          cache: "no-store",
          redirect: "error",
          signal: request.signal,
        });
        if (id !== generation) return;
        if ([401, 403].includes(response.status)) {
          stop();
          onStatus("denied");
          return;
        }
        if (!response.ok) throw new Error("Snapshot unavailable");
        const frame = await response.json();
        if (id !== generation) return;
        publish(frame);
      }
      if (id !== generation) return;
      socket = remoteSocket(
        "/v1/chat/stream?" + query + "&since=" + current.seq,
      );
      let synced = false;
      socket.onmessage = (event) => {
        if (id !== generation) return;
        try {
          publish(JSON.parse(event.data));
          if (id !== generation) return;
          watchdog();
          attempt = 0;
          if (!synced) onStatus("connected");
          synced = true;
        } catch {
          retry(true);
        }
      };
      socket.onclose = () => {
        if (id === generation) retry(!synced);
      };
    } catch {
      if (id === generation) retry(true);
    }
  }

  function suspend() {
    disconnect();
    current = null;
  }
  function resume() {
    suspend();
    if (!document.hidden) connect();
  }
  function stop() {
    stopped = true;
    suspend();
    window.removeEventListener("pagehide", suspend);
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("online", resume);
    document.removeEventListener("visibilitychange", resume);
  }
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", resume);
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);
  connect();
  return stop;
}
