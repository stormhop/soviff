const utf8 = new TextEncoder();
const decode = new TextDecoder();
const protocol = 4;
const noteKind = 31893;
let device = null;
let boot = "",
  skew = 0;
let relays = null;
let moving = null,
  movedAt = 0;

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("soviff-remote", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function stored(mode, run) {
  try {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction("state", mode);
        const request = run(transaction.objectStore("state"));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = transaction.onabort = () =>
          reject(transaction.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}
const save = () => stored("readwrite", (store) => store.put(device, "device"));

export async function forget() {
  device = null;
  await stored("readwrite", (store) => store.delete("device"));
  await discard();
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    await (await worker?.pushManager?.getSubscription())?.unsubscribe();
  } catch {}
}

const cacheKey = () =>
  crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: utf8.encode("Soviff saved chats"),
    },
    device.key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );

export async function remember(value) {
  if (device?.stage !== "session") return;
  try {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      await cacheKey(),
      utf8.encode(JSON.stringify(value)),
    );
    if (device)
      await stored("readwrite", (store) =>
        store.put({ nonce, data }, "chats"),
      );
  } catch {}
}

export async function remembered() {
  if (device?.stage !== "session") return undefined;
  try {
    const saved = await stored("readonly", (store) => store.get("chats"));
    if (!saved) return undefined;
    return JSON.parse(
      decode.decode(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: saved.nonce },
          await cacheKey(),
          saved.data,
        ),
      ),
    );
  } catch {
    return undefined;
  }
}

export async function discard() {
  await stored("readwrite", (store) => store.delete("chats"));
}

async function adopt(secret, patch) {
  const input = utf8.encode(secret);
  device = {
    ...device,
    ...patch,
    tag: new Uint8Array(await crypto.subtle.digest("SHA-256", input)),
    key: await crypto.subtle.importKey("raw", input, "HKDF", false, [
      "deriveKey",
      "deriveBits",
    ]),
  };
}

function parseInvitation(value) {
  try {
    const parts = value.split(".");
    if (
      parts[0] !== "v4" ||
      parts.length > 3 ||
      !/^[a-zA-Z0-9_-]{43}$/.test(parts[1])
    )
      throw Error();
    const origin = parts[2]
      ? atob(parts[2].replace(/-/g, "+").replace(/_/g, "/"))
      : document.documentElement.hasAttribute("data-app")
        ? ""
        : location.origin;
    if (
      origin &&
      (!origin.startsWith("https://") || new URL(origin).origin !== origin)
    )
      throw Error();
    return { origin, secret: parts[1] };
  } catch {
    throw Error("invitation");
  }
}

export function invitationFrom(text) {
  const link = new URL(text);
  if (
    link.origin !== location.origin ||
    link.pathname !== "/" ||
    !link.hash ||
    link.search ||
    link.username ||
    link.password
  )
    throw Error("invitation");
  const fragment = link.hash.slice(1);
  parseInvitation(fragment);
  return fragment;
}

export function deadline(ms, parent) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  setTimeout(() => {
    parent?.removeEventListener("abort", cancel);
    cancel();
  }, ms);
  return controller.signal;
}

async function greet(address, signal = deadline(9000)) {
  const response = await fetch(address + "/v2/hello", {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw Error("network");
  const info = await response.json();
  if (!info.boot || !Number.isFinite(info.time)) throw Error("network");
  if (info.protocol !== protocol) throw Error("version");
  return info;
}

function settle(address, info) {
  boot = info.boot;
  skew = info.time - Date.now();
  if (device.origin === address) return;
  device.origin = address;
  void save();
}

async function relayList() {
  if (relays) return relays;
  try {
    const response = await fetch("/relays.json");
    relays = response.ok ? await response.json() : [];
  } catch {
    return [];
  }
  return relays;
}

async function locate() {
  const list = await relayList();
  if (!list.length || !device) return "";
  const bits = (purpose, size) =>
    crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(0),
        info: utf8.encode("Soviff mailbox " + purpose),
      },
      device.key,
      size * 8,
    );
  const box = [...new Uint8Array(await bits("box", 16))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const key = await crypto.subtle.importKey(
    "raw",
    await bits("content", 32),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return new Promise((resolve) => {
    let newest = { time: 0, origin: "" };
    let left = list.length;
    let timer = setTimeout(finish, 7000);
    const sockets = [];
    function finish() {
      clearTimeout(timer);
      for (const socket of sockets) socket.close();
      resolve(newest.origin);
    }
    for (const url of list) {
      let open = true;
      let reading = Promise.resolve();
      const done = () => {
        if (!open) return;
        open = false;
        reading.then(() => {
          if (!--left) finish();
        });
      };
      try {
        const socket = new WebSocket(url);
        sockets.push(socket);
        socket.onerror = socket.onclose = done;
        socket.onopen = () =>
          socket.send(
            JSON.stringify([
              "REQ",
              "soviff",
              { kinds: [noteKind], "#d": [box], limit: 5 },
            ]),
          );
        socket.onmessage = (message) => {
          let event;
          try {
            event = JSON.parse(message.data);
          } catch {
            return;
          }
          if (event[0] === "EOSE" || event[0] === "CLOSED") done();
          if (event[0] !== "EVENT" || typeof event[2]?.content !== "string")
            return;
          reading = reading.then(async () => {
            try {
              const raw = Uint8Array.from(atob(event[2].content), (c) =>
                c.charCodeAt(0),
              );
              const note = JSON.parse(
                decode.decode(
                  await crypto.subtle.decrypt(
                    {
                      name: "AES-GCM",
                      iv: raw.slice(0, 12),
                      additionalData: utf8.encode(box),
                    },
                    key,
                    raw.slice(12),
                  ),
                ),
              );
              if (
                note.time <= newest.time ||
                new URL(note.origin).origin !== note.origin ||
                !note.origin.startsWith("https://")
              )
                return;
              if (!newest.time) {
                clearTimeout(timer);
                timer = setTimeout(finish, 700);
              }
              newest = note;
            } catch {}
          });
        };
      } catch {
        done();
      }
    }
  });
}

export async function hello() {
  const known = device.origin;
  const controller = new AbortController();
  const direct = known
    ? greet(known, deadline(9000, controller.signal)).then((info) => ({
        address: known,
        info,
      }))
    : Promise.reject(Error("network"));
  direct.catch(() => {});
  const search = async () => {
    if (known)
      await Promise.race([
        direct.then(
          () => {},
          () => {},
        ),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    if (controller.signal.aborted) throw Error("network");
    const address = await locate();
    if (!address || address === known) return direct;
    return {
      address,
      info: await greet(address, deadline(9000, controller.signal)),
    };
  };
  try {
    const found = await Promise.any([direct, search()]);
    settle(found.address, found.info);
  } catch (error) {
    const reasons = error.errors || [error];
    throw Error(
      reasons.some((reason) => reason.message === "version")
        ? "version"
        : "network",
    );
  } finally {
    controller.abort();
  }
}

function move() {
  if (moving || Date.now() - movedAt < 4000) return moving;
  moving = hello()
    .catch(() => {})
    .finally(() => {
      moving = null;
      movedAt = Date.now();
    });
  return moving;
}

export async function setup(fragment) {
  if (
    !globalThis.crypto?.subtle ||
    !window.isSecureContext ||
    !crypto.randomUUID ||
    !globalThis.indexedDB
  )
    throw Error("unsupported");
  if (fragment) {
    const next = parseInvitation(fragment);
    device = null;
    await adopt(next.secret, {
      stage: "pair",
      origin: next.origin,
      attempt: crypto.randomUUID(),
    });
    return { step: "pair" };
  }
  device = (await stored("readonly", (store) => store.get("device"))) || null;
  if (device?.stage === "finish" && device.until > Date.now())
    return { step: "finish", code: device.code };
  if (device?.stage === "session") return { step: "reader" };
  device = null;
  throw Error("missing");
}

function iv(sequence) {
  const result = new Uint8Array(12);
  new DataView(result.buffer).setBigUint64(4, BigInt(sequence));
  return result;
}
async function envelope(endpoint, path, options) {
  const { tag, key: material, attempt } = device;
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: utf8.encode("Soviff Remote v4 " + endpoint),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const content = JSON.stringify({
    path,
    attempt: path.startsWith("/v1/pair") ? attempt : undefined,
    boot,
    time: Date.now() + skew,
    post: options?.method === "POST",
    body: options?.body || "",
  });
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv(0) },
    key,
    utf8.encode(content),
  );
  const body = new Uint8Array(64 + encrypted.byteLength);
  body.set(tag);
  body.set(salt, 32);
  body.set(new Uint8Array(encrypted), 64);
  let seq = 0,
    inputSeq = 0;
  return {
    body,
    async input(data) {
      const nonce = iv(++inputSeq);
      nonce[0] = 1;
      return crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce },
        key,
        utf8.encode(data),
      );
    },
    async open(data) {
      const raw = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv(++seq) },
        key,
        data,
      );
      return decode.decode(raw);
    },
  };
}

export async function remoteFetch(path, options = {}) {
  if (!device) return new Response(null, { status: 401 });
  if (!boot) await hello();
  const endpoint = path === "/v1/commands" ? "/v2/action" : "/v2/box";
  const channel = await envelope(endpoint, path, options);
  let response;
  try {
    response = await fetch(device.origin + endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: options.signal,
      body: channel.body,
    });
  } catch (error) {
    void move();
    throw error;
  }
  if (response.status === 401) {
    const before = boot;
    await hello();
    if (boot !== before && options.method !== "POST" && !options.rechecked)
      return remoteFetch(path, { ...options, rechecked: true });
  }
  if (!response.ok) {
    if (response.status > 499) void move();
    return new Response(null, { status: response.status });
  }
  const data = JSON.parse(await channel.open(await response.arrayBuffer()));
  if (data.key) {
    if (path === "/v1/pair")
      await adopt(data.key, {
        stage: "finish",
        code: JSON.parse(data.body).code,
        until: Date.now() + 180000,
      });
    if (path === "/v1/pair/finish") {
      await adopt(data.key, { stage: "session", code: "", until: 0 });
      navigator.storage?.persist?.().catch(() => {});
    }
    await save();
  }
  return new Response(data.body || null, { status: data.status });
}

export function remoteSocket(path) {
  const socket = new WebSocket(
    "wss://" + new URL(device.origin).host + "/v2/stream",
  );
  socket.binaryType = "arraybuffer";
  let writes = Promise.resolve();
  let size = 0;
  const stream = {
    onmessage: null,
    onclose: null,
    close: () => socket.close(),
    send(text) {
      if (
        socket.readyState !== WebSocket.OPEN ||
        size > 64 ||
        socket.bufferedAmount > 131072
      )
        return false;
      size++;
      writes = writes
        .then(async () => {
          const packet = await (await channel).input(text);
          if (socket.readyState === WebSocket.OPEN) socket.send(packet);
          size--;
        })
        .catch(() => socket.close());
      return true;
    },
  };
  const channel = envelope("/v2/stream", path);
  socket.onopen = async () => {
    try {
      socket.send((await channel).body);
    } catch {
      socket.close();
    }
  };
  let queue = Promise.resolve();
  let pending = 0;
  socket.onmessage = (event) => {
    if (++pending > 128) {
      socket.close();
      return;
    }
    queue = queue
      .then(async () => {
        const data = await (await channel).open(event.data);
        pending--;
        stream.onmessage?.({ data });
      })
      .catch(() => socket.close());
  };
  socket.onclose = () => queue.finally(() => stream.onclose?.());
  return stream;
}
