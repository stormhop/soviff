import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const frontend = join(root, "apps/desktop/frontend");
const output = process.argv[2] && resolve(process.argv[2]);
if (!output || !existsSync(join(output, "CNAME"))) {
  console.error("usage: build-remote-site.mjs <soviff-remote checkout>");
  process.exit(1);
}
const temp = mkdtempSync(join(tmpdir(), "soviff-remote-site-"));
try {
  let build = process.env.SOVIFF_SMOKE_ASSETS;
  if (!build) {
    build = join(temp, "dist");
    execFileSync(process.execPath, [join(frontend, "node_modules/vite/bin/vite.js"), "build", "--outDir", build, "--emptyOutDir", "--logLevel", "warn"], { cwd: frontend, stdio: "inherit" });
  }
  const source = join(build, "remote");
  const relays = JSON.parse(readFileSync(join(source, "relays.json"), "utf8"));
  const policy = [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "manifest-src 'self'",
    ["connect-src 'self'", "https://*.trycloudflare.com", "wss://*.trycloudflare.com", ...relays].join(" "),
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  const files = readdirSync(source).filter((name) => !name.endsWith(".gz"));
  const keep = new Set([".git", ".nojekyll", "CNAME", "LICENSE", "README.md", "THIRD_PARTY_NOTICES.txt"]);
  for (const name of readdirSync(output)) if (!keep.has(name)) rmSync(join(output, name), { recursive: true });
  for (const name of files) cpSync(join(source, name), join(output, name));
  cpSync(join(build, "speech"), join(output, "speech"), { recursive: true });
  const charset = '<meta charset="utf-8" />\n';
  const page = readFileSync(join(source, "index.html"), "utf8");
  if (page.split(charset).length !== 2) throw new Error("Unexpected client page");
  writeFileSync(join(output, "index.html"), page.replace(charset, `${charset}    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <meta name="referrer" content="no-referrer" />\n`));
  const worker = readFileSync(join(source, "sw.js"), "utf8");
  const list = JSON.stringify(files.filter((name) => name !== "sw.js").map((name) => (name === "index.html" ? "/" : "/" + name)).sort());
  const digest = createHash("sha256");
  for (const name of files.sort()) if (name !== "sw.js") digest.update(name).update(readFileSync(join(output, name)));
  digest.update(worker.replace(/^const version.*$/m, ""));
  writeFileSync(join(output, "sw.js"), worker.replace(/^const version = .*$/m, `const version = "${digest.digest("hex").slice(0, 16)}";`).replace(/^const files = .*$/m, `const files = ${list};`));
  execFileSync(process.execPath, [join(root, "scripts/gen-third-party-notices.mjs"), join(output, "THIRD_PARTY_NOTICES.txt")], { stdio: "inherit" });
  writeFileSync(join(output, "THIRD_PARTY_NOTICES.txt"), readFileSync(join(output, "THIRD_PARTY_NOTICES.txt"), "utf8").replaceAll("\r\n", "\n"));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(`Remote client is ready in ${output}. Review, commit and push it to publish.`);
