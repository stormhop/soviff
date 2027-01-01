const assert = require("node:assert/strict");
const { hkdfSync, createDecipheriv, createHash } = require("node:crypto");

const secrets = new WeakMap();

async function watch(phone) {
  const known = new Map();
  secrets.set(phone, known);
  await phone.exposeFunction("recordSecret", (secret) => {
    known.set(createHash("sha256").update(secret).digest("hex"), secret);
  });
  await phone.addInitScript(() => {
    if (!crypto.subtle) return;
    const original = crypto.subtle.importKey.bind(crypto.subtle);
    crypto.subtle.importKey = (format, data, algorithm, extractable, usages) => {
      if (algorithm === "HKDF") {
        if (extractable) throw Error("Device key must not be extractable");
        void window.recordSecret(new TextDecoder().decode(data));
      }
      return original(format, data, algorithm, extractable, usages);
    };
  });
}

async function receipt(phone, response, request = response.request()) {
  const packet = request.postDataBuffer();
  const ciphertext = await response.body();
  const secret = secrets.get(phone).get(packet.subarray(0, 32).toString("hex"));
  assert(secret, "unknown device key");
  const key = hkdfSync(
    "sha256",
    secret,
    packet.subarray(32, 64),
    "Soviff Remote v4 /v2/action",
    32,
  );
  function open(data, n) {
    const iv = Buffer.alloc(12);
    iv.writeUInt32BE(n, 8);
    const decoder = createDecipheriv("aes-256-gcm", key, iv);
    decoder.setAuthTag(data.subarray(-16));
    return JSON.parse(
      Buffer.concat([
        decoder.update(data.subarray(0, -16)),
        decoder.final(),
      ]).toString(),
    );
  }
  const cmd = JSON.parse(open(packet.subarray(64), 0).body);
  assert(!packet.includes(cmd.id));
  assert(!ciphertext.includes('"state"'));
  return { cmd, result: JSON.parse(open(ciphertext, 1).body) };
}
module.exports = receipt;
module.exports.watch = watch;
