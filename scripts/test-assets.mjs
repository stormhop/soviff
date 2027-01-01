import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

export function frontendKey(dir, env) {
  const hash = createHash("sha256");
  const variables = Object.keys(env).filter((key) => key.startsWith("VITE_") || key === "NODE_ENV").sort();
  hash.update(JSON.stringify([process.platform, process.arch, process.version, variables.map((key) => [key, env[key]])]));
  const read = (file) => {
    const data = readFileSync(join(dir, file));
    hash.update(JSON.stringify([file, data.length]));
    hash.update(data);
  };
  for (const name of readdirSync(dir).sort()) {
    if (["src", "public", "scripts"].includes(name)) {
      const entries = readdirSync(join(dir, name), { recursive: true, withFileTypes: true });
      const files = entries.filter((entry) => entry.isFile()).map((entry) => relative(dir, join(entry.parentPath, entry.name)));
      for (const file of files.sort()) read(file);
    } else if (name.startsWith(".env") || /^(?:package(?:-lock)?\.json|index\.html|tsconfig.*\.json|vite\.config\..+)$/.test(name)) {
      read(name);
    }
  }
  const remote = join("..", "internal", "remote");
  if (existsSync(join(dir, remote))) {
    for (const name of readdirSync(join(dir, remote)).sort())
      if (/\.(css|js|html|json|webmanifest)$/.test(name)) read(join(remote, name));
  }
  if (existsSync(join(dir, "node_modules/.package-lock.json"))) read("node_modules/.package-lock.json");
  return hash.digest("hex");
}

export async function prepareAssets(frontend, cache, env, build) {
  const assets = join(cache, "assets");
  const stamp = join(cache, "frontend.key");
  const key = frontendKey(frontend, env);
  if (env.FRESH !== "1" && existsSync(stamp) && readFileSync(stamp, "utf8") === key && existsSync(join(assets, "index.html")))
    return assets;
  rmSync(stamp, { force: true });
  await build(assets);
  if (frontendKey(frontend, env) !== key) throw new Error("Frontend files changed during the build. Repeat the check.");
  writeFileSync(stamp, key);
  return assets;
}
